// Transaction execution: the only module allowed to advance the recovery state machine.
// Every gate is an injected host port; no boolean can stand in for evidence.

import { collectSwitchPreconditions } from './recovery-switch-gate.mjs'
import {
  callAdapter,
  callPort,
  fail,
  isRecord,
  refuse,
  settled,
  sha256
} from './recovery-transaction-results.mjs'
import { matchesConfirmationToken } from './offline-package.mjs'
import {
  assertResumableState,
  collectAdapterProblems,
  collectHostProblems,
  resolveRecoveryPaths
} from './recovery-engine.mjs'

export async function runRecoveryTransaction({
  state,
  adapter,
  host,
  input = {},
  now = () => new Date().toISOString()
}) {
  const adapterProblems = collectAdapterProblems(adapter)
  const stateProblems = assertResumableState(state)
  if (stateProblems.length > 0) {
    return {
      state,
      outcome: { ok: false, code: 'incomplete-inventory', details: stateProblems, hard: true },
      actions: []
    }
  }
  if (state.result === 'succeeded' || state.result === 'refused') {
    return {
      state,
      outcome: {
        ok: false,
        code: 'incomplete-inventory',
        details: ['Recovery already settled; no replay is allowed.'],
        hard: true
      },
      actions: []
    }
  }
  const hostProblems = collectHostProblems(host)
  const pathProblems = resolveRecoveryPaths(state.paths).problems
  const problems = [
    ...hostProblems.map((problem) => `incomplete-inventory: ${problem}`),
    ...adapterProblems.map((problem) => `adapter-missing: ${problem}`),
    ...pathProblems.map((problem) => `incomplete-inventory: ${problem}`)
  ]
  if (problems.length > 0) {
    const code = adapterProblems.length > 0 ? 'adapter-missing' : 'incomplete-inventory'
    const refused = refuse(state, code, problems, now())
    return settled(refused, [])
  }
  if (state.result === 'failed') {
    return {
      state,
      outcome: {
        ok: false,
        code: state.refusal?.code ?? 'switch-failed',
        details: ['A failed switch needs explicit operator recovery; no automatic reinstall loop.'],
        hard: false
      },
      actions: []
    }
  }
  const actions = []
  const at = now()
  let current = { ...state, updatedAt: at }

  // Gate 1: complete registration inventory with ownership, uninstaller and running identity.
  const registrations = await callPort(host, 'inspectRegistrations', {
    paths: current.paths,
    operationId: current.operationId
  })
  if (!registrations.ok) {
    const refused = refuse(current, 'registration-unsafe', registrations.details, at)
    return settled(refused, actions)
  }
  if (
    !Array.isArray(registrations.value.registrations) ||
    registrations.value.registrations.length !== 4
  ) {
    const refused = refuse(
      current,
      'incomplete-inventory',
      ['The registration inventory must cover both hives and both app ids.'],
      at
    )
    return settled(refused, actions)
  }

  // Gate 2: verify both long-lived rollback packages from their bytes, source, version and signature.
  const packages = await callPort(host, 'verifyPackages', {
    paths: current.paths,
    operationId: current.operationId,
    targetId: current.targetId
  })
  if (!packages.ok || !Array.isArray(packages.value.packages)) {
    const refused = refuse(
      current,
      'package-untrusted',
      packages.details ?? ['No verified rollback packages.'],
      at
    )
    return settled(refused, actions)
  }
  current = { ...current, step: 'packageverify' }
  actions.push({ kind: 'registercheck', ok: true })

  // Gate 3: independent quiescence, first-launch replay and space evidence.
  const quiescence = await callPort(host, 'collectQuiescence', {
    paths: current.paths,
    operationId: current.operationId,
    targetId: current.targetId
  })
  const launch = await callPort(host, 'verifyTargetFirstLaunch', {
    paths: current.paths,
    operationId: current.operationId,
    targetId: current.targetId
  })
  const space = await callPort(host, 'checkSpace', {
    paths: current.paths,
    operationId: current.operationId,
    targetId: current.targetId
  })
  const preconditions = collectSwitchPreconditions({
    registrations: registrations.value.registrations,
    installDir: registrations.value.installDir ?? current.paths.installDir,
    runningIdentity: registrations.value.runningIdentity,
    packages: packages.value.packages,
    quiescence: quiescence.ok ? quiescence.value : null,
    targetFirstLaunch: launch.ok ? launch.value : null,
    space: space.ok ? space.value : null,
    adapter,
    paths: current.paths,
    operationId: current.operationId,
    targetId: current.targetId,
    currentVersion: registrations.value.currentVersion ?? input.currentVersion ?? null
  })
  if (!preconditions.ok) {
    const code = preconditions.problems[0].split(':')[0]
    const refused = refuse(current, code, preconditions.problems, at)
    return settled(refused, actions)
  }
  current = { ...current, step: 'suspend', target: preconditions.target }
  actions.push({ kind: 'packageverify', ok: true })

  const suspend = await callAdapter(adapter, 'precheckAndSuspend', {
    operationId: current.operationId,
    paths: current.paths,
    suspensionScope:
      quiescence.value?.suspensionAppliesToTarget === true
        ? 'supported-version'
        : 'replay-free-copy',
    ownershipResolved: !preconditions.problems.some((problem) =>
      problem.startsWith('registration-unsafe')
    ),
    writersStopped:
      quiescence.value?.writersStopped?.ok === true &&
      quiescence.value?.processesStopped?.ok === true
  })
  if (!suspend.ok) {
    const refused = refuse(current, suspend.code, suspend.details, at)
    return settled(refused, actions)
  }
  const suspension = suspend.value.suspension
  if (
    !isRecord(suspension) ||
    typeof suspension.token !== 'string' ||
    suspension.token.length === 0
  ) {
    const refused = refuse(
      current,
      'adapter-failed',
      ['precheckAndSuspend returned no suspension.token.'],
      at
    )
    return settled(refused, actions)
  }
  // A marker never proves writers stopped; the type declares provesWritersStopped: false.
  if (suspension.provesWritersStopped !== false) {
    const refused = refuse(
      current,
      'quiescence-unproven',
      ['The suspension handle claims to prove writers stopped.'],
      at
    )
    return settled(refused, actions)
  }
  if (
    suspension.scopesDeclaredSupport === true &&
    (typeof suspension.buildId !== 'string' || suspension.buildId.length === 0)
  ) {
    const refused = refuse(
      current,
      'quiescence-unproven',
      ['Declared suspension support has no build identity.'],
      at
    )
    return settled(refused, actions)
  }
  if (!isRecord(suspend.value.layoutOwnership) || !isRecord(suspend.value.preflight)) {
    const refused = refuse(
      current,
      'adapter-failed',
      ['precheckAndSuspend returned no layoutOwnership/preflight.'],
      at
    )
    return settled(refused, actions)
  }
  current = {
    ...current,
    suspension: {
      token: suspension.token,
      buildId: suspension.buildId ?? null,
      scopesDeclaredSupport: suspension.scopesDeclaredSupport === true,
      provesWritersStopped: false,
      layoutOwnership: suspend.value.layoutOwnership,
      preflight: suspend.value.preflight
    }
  }
  actions.push({ kind: 'suspend', ok: true, token: suspension.token })

  const point = await callAdapter(adapter, 'createAndVerifyRecoveryPoint', {
    operationId: current.operationId,
    paths: current.paths,
    suspensionToken: current.suspension.token,
    resumeFromId: state.recoveryPoint?.id ?? null,
    layoutOwnership: current.suspension.layoutOwnership
  })
  if (!point.ok) {
    const refused = refuse(current, point.code, point.details, at)
    return settled(refused, actions)
  }
  const pointValue = point.value.recoveryPoint
  if (
    !isRecord(pointValue) ||
    typeof pointValue.id !== 'string' ||
    typeof pointValue.manifestPath !== 'string' ||
    pointValue.verified !== true
  ) {
    const refused = refuse(
      current,
      'recovery-point-failed',
      ['createAndVerifyRecoveryPoint returned no verified recoveryPoint.id/manifestPath.'],
      at
    )
    return settled(refused, actions)
  }
  current = {
    ...current,
    step: 'compatibility',
    recoveryPoint: { id: pointValue.id, manifestPath: pointValue.manifestPath, verified: true }
  }
  actions.push({ kind: 'recoveryPoint', ok: true, id: current.recoveryPoint.id })

  const compatibility = await callAdapter(adapter, 'evaluateCompatibility', {
    operationId: current.operationId,
    paths: current.paths,
    target: current.target,
    recoveryPoint: current.recoveryPoint,
    recoveryPointId: current.recoveryPoint.id,
    verifiedCopy: pointValue.verified === true,
    inventoryHash: current.suspension.preflight?.inventoryHash ?? null,
    suspensionToken: current.suspension.token
  })
  if (!compatibility.ok) {
    const refused = refuse(current, compatibility.code, compatibility.details, at)
    return settled(refused, actions)
  }
  const verdict = compatibility.value.verdict
  if (!['reuse_latest', 'require_confirmation', 'refuse'].includes(verdict)) {
    const refused = refuse(
      current,
      'compatibility-refused',
      ['evaluateCompatibility returned an unknown verdict.'],
      at
    )
    return settled(refused, actions)
  }
  const differences = Array.isArray(compatibility.value.differences)
    ? compatibility.value.differences
    : []
  const differencesHash = compatibility.value.differencesHash ?? sha256(differences)
  current = {
    ...current,
    compatibility: {
      verdict,
      differences,
      differencesHash,
      reason: compatibility.value.reason ?? null
    }
  }
  if (verdict === 'refuse') {
    const refused = refuse(
      current,
      'compatibility-refused',
      [
        `Compatibility refused: ${compatibility.value.reason ?? compatibility.value.detail ?? 'no reason'}`
      ],
      at
    )
    return settled(refused, actions)
  }
  actions.push({ kind: 'compatibility', ok: true, verdict, differencesHash })

  if (verdict === 'require_confirmation') {
    const confirmation = input.confirmation
    const ok =
      isRecord(confirmation) &&
      confirmation.explicit === true &&
      confirmation.snapshotId === current.recoveryPoint.id &&
      confirmation.targetId === current.targetId &&
      confirmation.targetVersion === current.target?.version &&
      confirmation.differencesHash === differencesHash &&
      confirmation.sealId === current.seal?.id &&
      typeof confirmation.acknowledgedAt === 'string' &&
      matchesConfirmationToken({
        token: confirmation.token,
        targetId: current.targetId,
        operationId: current.operationId,
        acknowledgedAt: confirmation.acknowledgedAt
      })
    if (!ok) {
      const seal = await callPort(host, 'sealLatestData', {
        operationId: current.operationId,
        paths: current.paths,
        recoveryPointId: current.recoveryPoint.id,
        differences,
        differencesHash,
        inventoryHash: current.suspension.preflight?.inventoryHash ?? null
      })
      if (!seal.ok) {
        const refused = refuse(current, 'recovery-point-failed', seal.details, at)
        return settled(refused, actions)
      }
      if (
        !isRecord(seal.value.seal) ||
        typeof seal.value.seal.id !== 'string' ||
        seal.value.verified !== true
      ) {
        const refused = refuse(
          current,
          'recovery-point-failed',
          ['The latest data seal was not verified.'],
          at
        )
        return settled(refused, actions)
      }
      current = {
        ...current,
        step: 'confirmation',
        seal: seal.value.seal,
        confirmation: {
          required: true,
          explicit: true,
          snapshotId: current.recoveryPoint.id,
          targetId: current.targetId,
          targetVersion: current.target?.version,
          differencesHash,
          differences,
          newestRecordAt: seal.value.newestRecordAt ?? null,
          sealId: seal.value.seal.id,
          reason: compatibility.value.reason ?? null
        }
      }
      return {
        state: current,
        outcome: {
          ok: false,
          code: 'confirmation-required',
          details: ['Explicit confirmation is required to restore the paired old snapshot.'],
          hard: false,
          confirmation: current.confirmation
        },
        actions
      }
    }
    const restore = await callAdapter(adapter, 'restoreWithConfirmation', {
      operationId: current.operationId,
      paths: current.paths,
      suspensionToken: current.suspension.token,
      recoveryPointId: current.recoveryPoint.id,
      manifestPath: current.recoveryPoint.manifestPath,
      inventoryHash: current.suspension.preflight?.inventoryHash ?? null,
      verdict,
      restartPermission: compatibility.value.restartPermission,
      differencesHash,
      differences,
      sealId: current.seal?.id,
      seal: current.seal,
      newestRecordAt: current.confirmation?.newestRecordAt ?? null,
      snapshotIdentityDomains: current.suspension.layoutOwnership?.identityDomains ?? [],
      noPendingReplay:
        launch.value?.noReplayGuarantee === true &&
        compatibility.value.restartPermission === 'declared',
      verifiedCopy: pointValue.verified === true,
      writersStopped:
        quiescence.value?.writersStopped?.ok === true &&
        quiescence.value?.processesStopped?.ok === true,
      confirmation: {
        explicit: true,
        targetBuildId: current.target?.buildId ?? null,
        recoveryPointId: current.recoveryPoint.id,
        snapshotId: current.recoveryPoint.id,
        acknowledgedAt: confirmation.acknowledgedAt,
        differencesHash,
        sealId: current.seal?.id,
        targetVersion: current.target?.version
      }
    })
    if (!restore.ok) {
      const refused = refuse(current, restore.code, restore.details, at)
      return settled(refused, actions)
    }
    current = {
      ...current,
      confirmation: {
        ...current.confirmation,
        restored: true,
        acknowledgedAt: confirmation.acknowledgedAt,
        sealId: confirmation.sealId
      }
    }
    actions.push({ kind: 'restoreWithConfirmation', ok: true })
  }

  // Official rollback: only the unmodified public build's readable offline state and clear
  // multi-profile replay sources may be admitted. Every other gate above stays unchanged.
  if (current.target?.kind === 'officialBaseline') {
    const publicRestore = await callAdapter(adapter, 'evaluatePublicRestore', {
      operationId: current.operationId,
      installRoot: current.paths.installDir,
      userDataPath: current.paths.userDataPath,
      recoveryRoot: current.paths.recoveryRoot,
      orcaHome: current.paths.orcaHome,
      installer: {
        ownershipResolved:
          Array.isArray(registrations.value.registrations) &&
          registrations.value.registrations.length === 4 &&
          !preconditions.problems.some((problem) => problem.startsWith('registration-unsafe')),
        uninstallerResolved: registrations.value.registrations.some(
          (entry) => entry.status === 'present' && typeof entry.uninstallString === 'string'
        ),
        pathsOwned: resolveRecoveryPaths(current.paths).ok,
        writersStopped:
          quiescence.value?.writersStopped?.ok === true &&
          quiescence.value?.processesStopped?.ok === true,
        earlyLaunchBlocked:
          launch.value?.willNotReplayTasks === true &&
          launch.value?.willNotReplayRemoteSideEffects === true
      },
      verifiedCopy: pointValue.verified === true,
      snapshotCompatible: verdict !== 'refuse',
      now: Date.parse(at)
    })
    if (!publicRestore.ok) {
      const refused = refuse(current, 'public-restore-refused', publicRestore.details, at)
      return settled(refused, actions)
    }
    const decision = publicRestore.value
    if (decision.verdict !== 'admit') {
      const refused = refuse(
        current,
        'public-restore-refused',
        [
          `Public restore refused: ${decision.reason ?? 'no admit verdict'}`,
          ...(decision.recovery ?? [])
        ],
        at
      )
      return settled(refused, actions)
    }
    actions.push({ kind: 'evaluatePublicRestore', ok: true, reason: decision.reason })
  }

  current = { ...current, step: 'switch' }
  if ((current.attempts?.switch ?? 0) >= 1) {
    const refused = refuse(
      current,
      'switch-failed',
      ['The switch already ran once; refusing an automatic reinstall loop.'],
      at
    )
    return settled(refused, actions)
  }
  current = { ...current, attempts: { ...current.attempts, switch: current.attempts.switch + 1 } }
  const switchResult = await callPort(host, 'applySwitch', {
    source: preconditions.source,
    target: current.target,
    operationId: current.operationId,
    suspensionToken: current.suspension.token,
    recoveryPointId: current.recoveryPoint.id,
    paths: current.paths
  })
  if (!switchResult.ok) {
    const failed = fail(current, 'switch-failed', switchResult.details, at)
    return settled(failed, actions)
  }
  current = { ...current, step: 'restartcheck' }
  actions.push({ kind: 'switch', ok: true })

  const restart = await callAdapter(adapter, 'verifyAfterRestart', {
    operationId: current.operationId,
    paths: current.paths,
    targetVersion: current.target?.version,
    recoveryPoint: current.recoveryPoint,
    manifestPath: current.recoveryPoint.manifestPath,
    recoveryPointId: current.recoveryPoint.id,
    suspension: current.suspension?.token
      ? {
          token: current.suspension.token,
          buildId: current.suspension.buildId,
          scopesDeclaredSupport: current.suspension.scopesDeclaredSupport,
          provesWritersStopped: false,
          version: 1
        }
      : null,
    businessChecks: input.businessChecks ?? []
  })
  const checks = Array.isArray(input.businessChecks) ? input.businessChecks : []
  if (
    !restart.ok ||
    restart.value.verdict !== 'consistent' ||
    checks.length === 0 ||
    checks.some((check) => check?.passed !== true) ||
    (Array.isArray(restart.value.checks) &&
      restart.value.checks.some((check) => check?.passed !== true))
  ) {
    const failed = fail(
      current,
      'restart-check-failed',
      restart.details ?? [`Post-startup verification: ${restart.value?.verdict ?? 'refused'}`],
      at
    )
    return settled(failed, actions)
  }
  current = { ...current, step: 'done', result: 'succeeded', refusal: null, suspension: null }
  return { state: current, outcome: { ok: true }, actions }
}

/** Cancellation releases the suspension; it never removes a verified recovery point. */
