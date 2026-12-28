import { commitHistory, rollbackPurpose } from './recovery-history.mjs'
import { continueRecovery } from './recovery-continuation.mjs'
// Transaction execution: the only module allowed to advance the recovery state machine.
// Every gate is an injected host port; no boolean can stand in for evidence.

import { collectSwitchPreconditions } from './recovery-switch-gate.mjs'
import {
  matchesRecoveryConfirmation,
  confirmationRequired,
  callAdapter,
  callPort,
  fail,
  isRecord,
  refuse,
  settled,
  sha256
} from './recovery-transaction-results.mjs'
import {
  assertResumableState,
  collectAdapterProblems,
  collectHostProblems,
  resolveRecoveryPaths
} from './recovery-contract.mjs'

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
  if (['restoring', 'restartcheck', 'prepared'].includes(state.step)) {
    return continueRecovery({ current: state, adapter, host, input, actions: [], at: now() })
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
    packages: packages.value.packages,
    paths: current.paths,
    operationId: current.operationId,
    targetId: current.targetId
  })
  const launch = await callPort(host, 'verifyTargetFirstLaunch', {
    packages: packages.value.packages,
    quiescence: quiescence.value,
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
    requiredKinds: packages.value.requiredKinds,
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
    const refused = refuse(
      current,
      code,
      [...(quiescence.details ?? []), ...preconditions.problems],
      at
    )
    return settled(refused, actions)
  }
  if (
    state.attempts?.switch ||
    state.step === 'restoring' ||
    (state.target && state.target.sha256 !== preconditions.target.sha256)
  ) {
    return settled(
      fail(
        current,
        'switch-failed',
        ['An interrupted write or changed target needs operator recovery.'],
        at
      ),
      actions
    )
  }
  const initial = { registrations, quiescence, launch }
  const recovery = { adapter, host, input, actions, at, initial }
  return suspendForRecovery(recovery, state, current, packages, preconditions)
}

async function suspendForRecovery(recovery, state, current, packages, preconditions) {
  const { adapter, host, input, actions, at, initial } = recovery
  const { quiescence } = initial
  const installation = packages.value.installation
  if (host.store && current.targetId === 'previousFork') {
    if (
      !installation ||
      installation.sourceVersion !== preconditions.source.displayVersion ||
      (state.installation && sha256(state.installation) !== sha256(installation))
    ) {
      return settled(
        refuse(current, 'package-untrusted', ['Installed version or package index changed.'], at),
        actions
      )
    }
    current = { ...current, installation }
  }
  const pairedPackage = packages.value.packages.find(
    (pkg) => pkg.kind === preconditions.target.kind
  )
  const paired = pairedPackage?.point
  if (paired && state.recoveryPoint && paired.id !== state.recoveryPoint.id) {
    return settled(refuse(current, 'package-untrusted', ['Paired snapshot changed.'], at), actions)
  }
  let transition
  if (!state.suspension && adapter.retire) {
    const retired = await adapter.retire({
      paths: current.paths,
      sourceBuildId: preconditions.source.displayVersion,
      successor: {
        operationId: current.operationId,
        session: current.session,
        ...rollbackPurpose(
          current.targetId,
          preconditions.source,
          pairedPackage,
          quiescence.value.inventoryHash
        )
      }
    })
    transition = retired.transition
    if (transition) {
      current = { ...current, operationId: transition.operationId, session: transition.session }
    }
    if (!retired.ok) {
      return settled(refuse(current, 'quiescence-unproven', [retired.detail], at), actions)
    }
  }
  current = { ...current, step: 'suspend', target: preconditions.target }
  actions.push({ kind: 'packageverify', ok: true })

  const suspend = await callAdapter(adapter, 'precheckAndSuspend', {
    expectedBuildId: current.target.version,
    sourceBuildId: preconditions.source.displayVersion,
    suspensionToken:
      state.suspension?.token ?? (transition?.started ? transition.token : undefined),
    newToken: transition?.token,
    pendingTransfer: !!transition,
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
  const refusal = suspensionRefusal(current, suspension, suspend.value, at)
  if (refusal) {
    return settled(refusal, actions)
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

  await input.checkpoint?.(current)
  await commitHistory(current.paths.recoveryRoot, transition)
  const point = await callAdapter(adapter, 'createAndVerifyRecoveryPoint', {
    operationId: current.operationId,
    paths: current.paths,
    suspensionToken: current.suspension.token,
    resumeFromId: state.recoveryPoint?.id ?? paired?.id ?? null,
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
    recoveryPoint: pointValue
  }
  actions.push({ kind: 'recoveryPoint', ok: true, id: current.recoveryPoint.id })
  return selectRecoveryData(
    recovery,
    current,
    { source: preconditions.source, installation },
    pairedPackage,
    paired
  )
}

function suspensionRefusal(current, suspension, value, at) {
  if (
    !isRecord(suspension) ||
    typeof suspension.token !== 'string' ||
    suspension.token.length === 0
  ) {
    return refuse(
      current,
      'adapter-failed',
      ['precheckAndSuspend returned no suspension.token.'],
      at
    )
  }
  // A marker never proves writers stopped; the type declares provesWritersStopped: false.
  if (suspension.provesWritersStopped !== false) {
    return refuse(
      current,
      'quiescence-unproven',
      ['The suspension handle claims to prove writers stopped.'],
      at
    )
  }
  if (
    suspension.scopesDeclaredSupport === true &&
    (typeof suspension.buildId !== 'string' || suspension.buildId.length === 0)
  ) {
    return refuse(
      current,
      'quiescence-unproven',
      ['Declared suspension support has no build identity.'],
      at
    )
  }
  if (!isRecord(value.layoutOwnership) || !isRecord(value.preflight)) {
    return refuse(
      current,
      'adapter-failed',
      ['precheckAndSuspend returned no layoutOwnership/preflight.'],
      at
    )
  }
  return null
}

async function selectRecoveryData(recovery, current, origin, pairedPackage, paired) {
  const { adapter, host, input, actions, at, initial } = recovery
  const { launch } = initial
  const pointValue = current.recoveryPoint
  const compatibility = await callAdapter(adapter, 'evaluateCompatibility', {
    operationId: current.operationId,
    paths: current.paths,
    target: { ...current.target, launchVerified: launch.value?.verifiedOffline === true },
    pairedFacts: paired?.facts,
    pairedPackage,
    sourceVersion: origin.source.displayVersion,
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

  const binding = {
    paths: current.paths,
    operationId: current.operationId,
    token: current.suspension.token,
    expectedBuildId: current.target.version
  }
  const sealLatest = () =>
    callPort(host, 'sealLatestData', {
      operationId: current.operationId,
      paths: current.paths,
      recoveryPointId: current.recoveryPoint.id,
      differences,
      differencesHash,
      inventoryHash: current.suspension.preflight.inventoryHash
    })
  if (verdict === 'reuse_latest') {
    const sealed = await sealLatest()
    if (!sealed.ok || !sealed.value.verified || !sealed.value.seal?.id) {
      return settled(
        refuse(
          current,
          'recovery-point-failed',
          sealed.details ?? ['Seal verification failed.'],
          at
        ),
        actions
      )
    }
    current = { ...current, seal: sealed.value.seal }
  }
  let restoreArgs = null
  if (verdict === 'require_confirmation') {
    const confirmation = input.confirmation
    if (!matchesRecoveryConfirmation({ current, confirmation, differencesHash })) {
      const seal = await sealLatest()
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
      return confirmationRequired({
        current,
        seal,
        compatibility,
        differencesHash,
        differences,
        actions
      })
    }
    restoreArgs = snapshotRestoreArgs(current, compatibility, confirmation, initial)
  }
  return prepareRecoveryWrite(recovery, current, origin, compatibility, binding, restoreArgs)
}

function snapshotRestoreArgs(current, compatibility, confirmation, { launch, quiescence }) {
  const { verdict, differences, differencesHash } = current.compatibility
  return {
    target: compatibility.value.target,
    pointInventoryHash: current.recoveryPoint.inventoryHash,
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
      launch.value?.willNotReplayTasks === true &&
      compatibility.value.restartPermission === 'declared',
    verifiedCopy: current.recoveryPoint.verified === true,
    writersStopped:
      quiescence.value?.writersStopped?.ok === true &&
      quiescence.value?.processesStopped?.ok === true,
    confirmation: {
      explicit: true,
      targetBuildId: compatibility.value.target?.buildId ?? current.target?.version,
      recoveryPointId: current.recoveryPoint.id,
      snapshotId: current.recoveryPoint.id,
      acknowledgedAt: confirmation.acknowledgedAt,
      differencesHash,
      sealId: current.seal?.id,
      targetVersion: current.target?.version
    }
  }
}

async function prepareRecoveryWrite(
  recovery,
  current,
  origin,
  compatibility,
  binding,
  restoreArgs
) {
  const { adapter, host, input, actions, at } = recovery
  const { source, installation } = origin
  const selection = restoreArgs ? 'snapshot' : 'latest'
  const capture = {
    operationId: current.operationId,
    targetId: current.targetId,
    selection,
    recoveryPoint: current.recoveryPoint,
    seal: current.seal,
    paths: current.paths
  }
  const protectedRun = typeof adapter.captureBusinessExpectation === 'function'
  if (host.store && !protectedRun) {
    return settled(
      refuse(current, 'adapter-missing', ['Missing business verification.'], at),
      actions
    )
  }
  let expectation
  if (protectedRun) {
    const captured = await adapter.captureBusinessExpectation(capture)
    if (!captured.ok || !captured.expectation) {
      return settled(
        refuse(
          current,
          'recovery-point-failed',
          [captured.detail ?? 'Missing business expectation.'],
          at
        ),
        actions
      )
    }
    expectation = captured.expectation
  }
  const expectedHash = restoreArgs
    ? (compatibility.value.expectedRestoredHash ?? current.recoveryPoint.inventoryHash)
    : current.suspension.preflight.inventoryHash
  const intent = {
    ...capture,
    ...(installation ? { installation } : {}),
    ...(compatibility.value.profileAdmission
      ? { profileAdmission: { ...compatibility.value.profileAdmission, selection } }
      : {}),
    session: current.session,
    source,
    target: current.target,
    expectation,
    expectedHash,
    restoreArgs
  }
  current = { ...current, intent, step: restoreArgs ? 'restoring' : 'prepared' }
  if (protectedRun) {
    const writing = await adapter.markRecoveryWrite({ ...binding, intentDigest: sha256(intent) })
    if (!writing.ok) {
      return settled(refuse(current, 'adapter-failed', [writing.detail], at), actions)
    }
    await input.checkpoint(current)
  }
  return continueRecovery({ current, ...recovery })
}
