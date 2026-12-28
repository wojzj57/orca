import { callAdapter, callPort, fail, settled, sha256 } from './recovery-transaction-results.mjs'
import {
  collectRegistrationProblems,
  resolveReplacementSource
} from './windows-install-registry.mjs'
import { resolveRecoveryPaths } from './recovery-contract.mjs'

function paused(current, actions, reason, at) {
  const refusal = { code: 'restart-check-failed', details: [reason], at, hard: false }
  return settled({ ...current, result: 'in-progress', refusal }, actions)
}

async function authorize(state, adapter, input) {
  const saved = await input.reload()
  const { intent } = state
  if (
    !intent?.expectation ||
    state.operationId !== intent.operationId ||
    state.session !== intent.session ||
    state.targetId !== intent.targetId ||
    sha256(state.paths) !== sha256(intent.paths) ||
    sha256(state.recoveryPoint) !== sha256(intent.recoveryPoint) ||
    sha256(state.seal) !== sha256(intent.seal) ||
    sha256(state.target) !== sha256(intent.target) ||
    saved?.step !== state.step ||
    saved?.operationId !== state.operationId ||
    saved?.attempts?.switch !== state.attempts.switch ||
    !saved?.intent ||
    sha256(saved.intent) !== sha256(intent)
  ) {
    return false
  }
  const binding = {
    paths: state.paths,
    operationId: state.operationId,
    token: state.suspension?.token,
    expectedBuildId: state.target.version,
    intentDigest: sha256(saved.intent)
  }
  const checked = await adapter.verifyRecoveryWrite(binding)
  if (checked.ok === true) {
    return true
  }
  if (state.step !== 'restartcheck' || state.attempts.switch !== 1) {
    return false
  }
  return (await adapter.verifyCompletedReceipt(binding)).ok === true
}

async function refresh(current, host, switched) {
  const { paths, targetId, target, intent } = current
  const inspected = await host.inspectRegistrations({ paths })
  if (!inspected.ok || collectRegistrationProblems(inspected).length) {
    throw new Error('Install ownership changed.')
  }
  const owner = resolveReplacementSource(inspected.registrations, paths.installDir)
  if (!owner || owner.hive !== 'HKCU') {
    throw new Error('Missing owned install.')
  }
  if (switched) {
    if (owner.appId !== target.product || owner.displayVersion !== target.version) {
      throw new Error('Unexpected installed target.')
    }
    const verified = await host.store.verifyInstalled({
      installDir: paths.installDir,
      version: target.version,
      kind: target.kind
    })
    if (!verified.ok) {
      throw new Error(verified.reason)
    }
  } else if (sha256(owner) !== sha256(intent.source)) {
    throw new Error('Original installation changed.')
  }
  const inventory = await host.verifyPackages({ paths, targetId })
  const pkg = inventory.packages?.find((p) => p.kind === target.kind)
  if (
    !inventory.ok ||
    (intent.installation &&
      (inventory.installation?.after !== intent.installation.after ||
        (inventory.installation.before !== intent.installation.before &&
          (!switched || inventory.installation.before !== intent.installation.after)))) ||
    !pkg ||
    pkg.sha256 !== target.sha256 ||
    pkg.point?.id !== current.recoveryPoint.id ||
    pkg.point.inventoryHash !== current.recoveryPoint.inventoryHash ||
    (intent.profileAdmission &&
      (intent.profileAdmission.selection !== intent.selection ||
        !pkg.point.facts ||
        sha256(intent.profileAdmission.profileIds) !== sha256(pkg.point.facts.profileIds) ||
        sha256(intent.profileAdmission.identityDomains) !==
          sha256(pkg.point.facts.identityDomains)))
  ) {
    throw new Error('Recovery package or paired copy changed.')
  }
  const idle = await host.checkWriters(paths)
  if (!idle.ok) {
    throw new Error(idle.reason)
  }
  return { inspected, packages: inventory.packages }
}

async function businessChecks(current, host, adapter, input, initial, switched, actions, at) {
  const { paths, targetId, target, intent } = current
  let registration = initial?.registrations.value
  let quiet = initial?.quiescence.value
  let launch = initial?.launch.value
  if (intent.expectation) {
    const { inspected, packages } = await refresh(current, host, switched)
    registration = inspected
    quiet = await host.collectQuiescence({ paths, targetId, packages })
    if (!quiet.ok) {
      throw new Error(quiet.reason)
    }
    launch = await host.verifyTargetFirstLaunch({ paths, targetId, packages, quiescence: quiet })
    if (!launch.ok) {
      throw new Error(launch.reason)
    }
  }
  let decision = null
  if (target.kind === 'officialBaseline') {
    const admission = await callAdapter(adapter, 'evaluatePublicRestore', {
      ...paths,
      operationId: current.operationId,
      installRoot: paths.installDir,
      verifiedBaseline: target,
      recoveryPoint: current.recoveryPoint,
      profileAdmission: intent.profileAdmission,
      installer: {
        ownershipResolved: registration.registrations.length === 4,
        uninstallerResolved: registration.registrations.some(
          (entry) => entry.status === 'present' && entry.uninstallString
        ),
        pathsOwned: resolveRecoveryPaths(paths).ok,
        writersStopped: quiet.writersStopped.ok && quiet.processesStopped.ok,
        earlyLaunchBlocked: launch.willNotReplayTasks && launch.willNotReplayRemoteSideEffects
      },
      verifiedCopy: current.recoveryPoint.verified === true,
      snapshotCompatible: current.compatibility.verdict !== 'refuse',
      now: intent.expectation ? Date.now() : Date.parse(at)
    })
    if (!admission.ok || admission.value.verdict !== 'admit') {
      throw new Error(admission.details?.join(' ') ?? admission.value.reason)
    }
    decision = admission.value
    if (!switched) {
      actions.push({ kind: 'evaluatePublicRestore', ok: true, reason: decision.reason })
    }
  }
  const checks =
    input.collectChecks?.({
      state: current,
      launch,
      quiescence: quiet,
      publicRestore: decision,
      targetId
    }) ??
    input.businessChecks ??
    []
  if (!checks.length || checks.some((check) => check?.passed !== true)) {
    throw new Error('Business checks did not pass.')
  }
  if (!intent.expectation && !switched) {
    return
  }
  const verified = await callAdapter(adapter, 'verifyAfterRestart', {
    ...intent,
    suspension: current.suspension,
    targetVersion: target.version,
    recoveryPointId: current.recoveryPoint.id,
    manifestPath: current.recoveryPoint.manifestPath,
    businessChecks: checks
  })
  const results = verified.value?.checks
  if (
    !verified.ok ||
    verified.value.verdict !== 'consistent' ||
    !Array.isArray(results) ||
    results.some((row) => row.passed !== true) ||
    (intent.expectation && results.filter((row) => row.name === 'live-business-state').length !== 1)
  ) {
    throw new Error(
      verified.details?.join(' ') ?? 'Live target data differs from the verified recovery plan.'
    )
  }
}

export async function continueRecovery({ current, adapter, host, input, actions, at, initial }) {
  const { intent } = current
  const protectedRun = typeof adapter.captureBusinessExpectation === 'function'
  try {
    if (
      !intent ||
      (!protectedRun && !initial) ||
      (protectedRun && !(await authorize(current, adapter, input)))
    ) {
      throw new Error('Recovery checkpoint is not bound to this operation.')
    }
    if (current.step !== 'restartcheck') {
      if (current.attempts.switch !== 0) {
        throw new Error('Switch status is uncertain. Refusing another attempt.')
      }
      if (current.step === 'restoring') {
        if (!intent.restoreArgs) {
          throw new Error('Missing confirmed restore plan.')
        }
        if (protectedRun) {
          await refresh(current, host, false)
        }
        const restored = await callAdapter(adapter, 'restoreWithConfirmation', {
          ...intent.restoreArgs,
          targetId: current.targetId,
          intentDigest: sha256(intent),
          resuming: !initial
        })
        if (!restored.ok) {
          throw new Error(restored.details.join(' '))
        }
        const prepared = {
          ...current,
          step: 'prepared',
          confirmation: {
            ...current.confirmation,
            restored: true,
            acknowledgedAt: intent.restoreArgs.confirmation.acknowledgedAt
          }
        }
        actions.push({ kind: 'restoreWithConfirmation', ok: true })
        await businessChecks(prepared, host, adapter, input, initial, false, actions, at)
        await input.checkpoint?.(prepared)
        current = prepared
      } else {
        await businessChecks(current, host, adapter, input, initial, false, actions, at)
      }
      if (protectedRun && !(await authorize(current, adapter, input))) {
        throw new Error('Recovery checkpoint changed.')
      }
      current = { ...current, step: 'switch', attempts: { switch: 1 } }
      await input.checkpoint?.(current)
      const result = await callPort(host, 'applySwitch', {
        source: intent.source,
        expectedHash: intent.expectedHash,
        target: current.target,
        operationId: current.operationId,
        suspensionToken: current.suspension.token,
        recoveryPointId: current.recoveryPoint.id,
        paths: current.paths
      })
      if (!result.ok) {
        return settled(fail(current, 'switch-failed', result.details, at), actions)
      }
      current = { ...current, step: 'restartcheck' }
      actions.push({ kind: 'switch', ok: true })
      await input.checkpoint?.(current)
    }
    if (
      current.attempts.switch !== 1 ||
      (protectedRun && !(await authorize(current, adapter, input)))
    ) {
      throw new Error('Missing verified switch receipt.')
    }
    await businessChecks(current, host, adapter, input, initial, true, actions, at)
    if (protectedRun && !(await authorize(current, adapter, input))) {
      throw new Error('Release checkpoint changed.')
    }
    return {
      state: { ...current, step: 'done', result: 'succeeded', refusal: null },
      outcome: { ok: true },
      actions
    }
  } catch (error) {
    if (current.step === 'switch') {
      return settled(fail(current, 'switch-failed', [error.message], at), actions)
    }
    if (!protectedRun) {
      return settled(fail(current, 'restart-check-failed', [error.message], at), actions)
    }
    return paused(current, actions, error.message, at)
  }
}

export async function publishVerifiedRecovery(state, verification, host, store, dataAdapter) {
  if (state.intent?.expectation) {
    await store.save(verification.recoveryRoot, { ...state, result: 'in-progress' })
    if (!(await dataAdapter.verifyIssuedRelease(verification)).ok) {
      throw new Error('Recovery changed during terminal publication.')
    }
  }
  if (
    state.intent?.expectation &&
    state.targetId === 'previousFork' &&
    !(await host.store.publishInstalledTarget(state)).ok
  ) {
    throw new Error('Missing verified installed package index.')
  }
  const official = state.targetId === 'official' && state.intent?.expectation
  if (!official) {
    await store.save(verification.recoveryRoot, state)
  }
  if (
    state.intent?.expectation &&
    !(
      await dataAdapter.confirmTerminal({
        ...verification,
        state,
        publishOfficial: official
          ? (completed) => store.save(verification.recoveryRoot, completed)
          : undefined
      })
    ).ok
  ) {
    throw new Error('Missing verified terminal receipt.')
  }
}
