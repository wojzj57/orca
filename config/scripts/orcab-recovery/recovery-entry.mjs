import { cancelEntry, hasPausedRefusal } from './pending-cancellation.mjs'
import { matchesArchiveRequest, historyNotice } from './recovery-history.mjs'
import { entryProblem, nextOfficialProblem, nextOfficialRequest } from './next-recovery.mjs'
import { publishVerifiedRecovery } from './recovery-continuation.mjs'
import { withRecoveryMaintenance } from './recovery-maintenance.mjs'
// Independent offline recovery host: injected system adapters only, no Electron, no network,
// no in-use Orca client. Every real mutation is behind a host port; the default is a refusal.

import { checkSessionOwner } from './recovery-contract.mjs'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import {
  ORCAB_DISPLAY_NAME,
  HIVE_CURRENT_USER,
  HIVE_LOCAL_MACHINE,
  OFFICIAL_APP_ID,
  FORK_APP_ID,
  classifyRegistration,
  uninstallRegistryKey
} from './windows-install-registry.mjs'
import {
  FORK_INSTALLER_NAME,
  OFFICIAL_REPOSITORY,
  FORK_REPOSITORY,
  verifyOfflinePackage
} from './offline-package.mjs'
import {
  HOST_PORTS,
  RECOVERY_STATE_FILENAME,
  assertResumableState,
  initialState,
  resolveRecoveryPaths,
  runRecoveryTransaction
} from './recovery-engine.mjs'
import { createDataAdapterRuntime } from './data-adapter-runtime.mjs'

/** Real product evidence for the post-startup gate; target-specific checks are never shared. */
export function collectProductionBusinessChecks({
  state,
  launch,
  quiescence,
  publicRestore,
  targetId
}) {
  const q = isRecord(quiescence) ? quiescence : {}
  const firstLaunch = isRecord(launch) ? launch : {}
  const decision = isRecord(publicRestore) ? publicRestore : {}
  const checks = [
    {
      name: 'recovery-point-remains-restorable',
      passed:
        state === null ||
        state.recoveryPoint === null ||
        (isRecord(state.recoveryPoint) &&
          state.recoveryPoint.verified === true &&
          typeof state.recoveryPoint.id === 'string'),
      detail: 'no prior recovery point, or createAndVerifyRecoveryPoint produced a verified one'
    },
    {
      name: 'compatibility-not-refused',
      passed:
        state === null ||
        state.compatibility === null ||
        (isRecord(state.compatibility) &&
          ['reuse_latest', 'require_confirmation'].includes(state.compatibility.verdict)),
      detail: 'evaluateCompatibility has not refused the paired snapshot'
    },
    {
      name: 'verified-copy',
      passed: q.replayFreeEvidence === true && isRecord(q.replayFree) && q.replayFree.ok === true,
      detail: 'verifyRecoveryPointCopy reported a verified offline recovery copy'
    },
    {
      name: 'writers-stopped',
      passed:
        isRecord(q.writersStopped) &&
        q.writersStopped.ok === true &&
        isRecord(q.processesStopped) &&
        q.processesStopped.ok === true,
      detail: 'collectQuiescence proved user-data writers and install processes stopped'
    },
    {
      name: 'no-replay-on-first-launch',
      passed:
        firstLaunch.ok === true &&
        firstLaunch.willNotReplayTasks === true &&
        firstLaunch.willNotReplayRemoteSideEffects === true,
      detail: 'verifyTargetFirstLaunch proved no task or remote side-effect replay'
    },
    {
      name: 'transaction-in-progress',
      passed: state === null || state.result === 'in-progress',
      detail: 'no settled or failed transaction may be restarted'
    }
  ]
  if (targetId === 'official') {
    checks.push({
      name: 'public-restore-admitted',
      passed: targetId === 'official' && decision.verdict === 'admit',
      detail: 'evaluatePublicRestore admitted the unmodified public build'
    })
  } else if (targetId === 'previousFork') {
    checks.push({
      name: 'fork-restart-supported',
      passed:
        q.suspensionAppliesToTarget === true &&
        isRecord(q.suspensionSupport) &&
        q.suspensionSupport.scopesDeclaredSupport === true &&
        firstLaunch.verifiedOffline === true,
      detail: 'the retained fork declares the sentinel protocol and an offline first start'
    })
  } else {
    checks.push({
      name: 'recovery-target-enumerated',
      passed: false,
      detail: 'only official and previousFork are recovery targets'
    })
  }
  return checks
}

export const RECOVERY_ENTRY_VERSION = 1
export const RECOVERY_CLI_NAME = 'orcab-recovery'
export const RECOVERY_ROOT_NAME = 'OrcabRecovery'
export const ROLLBACK_DIR_NAME = 'packages'
export const SNAPSHOT_DIR_NAME = 'snapshots'
import { GUARD_FILE_NAME, evidenceDigest } from './recovery-evidence.mjs'
export { GUARD_FILE_NAME }

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Registry keys are derived from app ids, never read from a manifest or user input. */
export function registryReadPlan() {
  const plan = []
  for (const hive of [HIVE_CURRENT_USER, HIVE_LOCAL_MACHINE]) {
    for (const appId of [OFFICIAL_APP_ID, FORK_APP_ID]) {
      plan.push({ hive, appId, key: uninstallRegistryKey(appId) })
    }
  }
  return plan
}

/** An adapter that only returns what the host explicitly reports; no implicit success. */
export function createRecoveryHost({
  registry = {},
  packages = {},
  quiescence = {},
  firstLaunch = {},
  space = {},
  sealing = {},
  switches = {},
  now = () => new Date().toISOString()
} = {}) {
  const readRegistry = (hive, appId, field) => {
    const key = uninstallRegistryKey(appId)
    const entry = registry?.[hive]?.[key]
    if (!isRecord(entry)) {
      return null
    }
    return entry[field] ?? null
  }
  const host = {
    inspectRegistrations: async () => {
      if (registry.readError) {
        return { ok: false, reason: registry.readError }
      }
      const registrations = registryReadPlan().map(({ hive, appId }) =>
        classifyRegistration({
          hive,
          appId,
          displayName: readRegistry(hive, appId, 'DisplayName'),
          displayVersion: readRegistry(hive, appId, 'DisplayVersion'),
          installLocation: readRegistry(hive, appId, 'InstallLocation'),
          uninstallString: readRegistry(hive, appId, 'UninstallString'),
          publisher: readRegistry(hive, appId, 'Publisher'),
          readError: registry[hive]?.[uninstallRegistryKey(appId)]?.readError ?? null
        })
      )
      return {
        ok: true,
        registrations,
        installDir: registry.installDir,
        runningIdentity: registry.runningIdentity,
        checkedAt: now()
      }
    },
    verifyPackages: async ({ paths, targetId }) => {
      const entries = Array.isArray(packages.entries) ? packages.entries : []
      if (entries.length !== 2) {
        return { ok: false, reason: 'Both long-lived rollback packages are required.' }
      }
      const verified = []
      for (const entry of entries) {
        const bytes =
          typeof packages.readBytes === 'function'
            ? await packages.readBytes(entry, paths)
            : packages.bytes?.[entry.kind]
        const signature =
          typeof packages.readSignature === 'function'
            ? await packages.readSignature(entry, paths)
            : undefined
        const result = verifyOfflinePackage({
          pkg: entry,
          bytes,
          signature,
          verifier: packages.verifier,
          expected: {
            kind: entry.kind,
            product: entry.product,
            version: entry.version,
            sha256: entry.sha256,
            bytes: entry.bytes,
            displayName: entry.displayName
          }
        })
        if (!result.ok) {
          return { ok: false, reason: result.problems.join(' ') }
        }
        verified.push({ ...entry, verified: true })
      }
      if (
        !verified.some((entry) => entry.kind === 'officialBaseline') ||
        !verified.some((entry) => entry.kind === 'verifiedFork')
      ) {
        return { ok: false, reason: 'Rollback inventory is incomplete.' }
      }
      if (!['official', 'previousFork'].includes(targetId)) {
        return { ok: false, reason: `Unknown recovery target ${targetId}.` }
      }
      return { ok: true, packages: verified, checkedAt: now() }
    },
    collectQuiescence: async () => {
      if (!isRecord(quiescence) || quiescence.ok !== true) {
        return { ok: false, reason: quiescence?.reason ?? 'No quiescence evidence.' }
      }
      return { ...quiescence, checkedAt: quiescence.checkedAt ?? now() }
    },
    verifyTargetFirstLaunch: async () => {
      if (!isRecord(firstLaunch) || firstLaunch.ok !== true) {
        return { ok: false, reason: firstLaunch?.reason ?? 'No offline first-launch check.' }
      }
      return { ...firstLaunch, checkedAt: firstLaunch.checkedAt ?? now() }
    },
    checkSpace: async () => {
      if (!isRecord(space) || space.ok !== true) {
        return { ok: false, reason: space?.reason ?? 'No space check.' }
      }
      return { ...space, checkedAt: space.checkedAt ?? now() }
    },
    sealLatestData: async (args) => {
      if (typeof sealing.apply === 'function') {
        const result = await sealing.apply(args)
        return isRecord(result) ? result : { ok: false, reason: 'Seal produced no result.' }
      }
      if (isRecord(sealing) && sealing.ok === true && isRecord(sealing.seal)) {
        return { ...sealing, checkedAt: now() }
      }
      return { ok: false, reason: sealing?.reason ?? 'No verified seal of the latest data.' }
    },
    applySwitch: async (args) => {
      if (typeof switches.apply !== 'function') {
        return { ok: false, reason: 'No isolated switch adapter was supplied.' }
      }
      const result = await switches.apply(args)
      return isRecord(result) && result.ok === true
        ? { ok: true, checkedAt: now() }
        : { ok: false, reason: result?.reason ?? 'Switch refused.' }
    }
  }
  const missing = HOST_PORTS.filter((name) => typeof host[name] !== 'function')
  if (missing.length > 0) {
    throw new Error(`Recovery host is missing ${missing.join(', ')}.`)
  }
  return host
}

/** Progress is journaled through an injected store; a torn write never looks like success. */
export function createStateStore({ read, write, remove } = {}) {
  return {
    load: async (root) => {
      const value =
        typeof read === 'function' ? await read(join(root, RECOVERY_STATE_FILENAME)) : null
      if (value === null || value === undefined) {
        return null
      }
      return typeof value === 'string' ? JSON.parse(value) : value
    },
    save: async (root, state) => {
      if (typeof write !== 'function') {
        throw new Error('Recovery entry needs an explicit state writer.')
      }
      await write(join(root, RECOVERY_STATE_FILENAME), JSON.stringify(state, null, 2))
      return state
    },
    clear: async (root) => {
      if (typeof remove === 'function') {
        await remove(join(root, RECOVERY_STATE_FILENAME))
      }
    }
  }
}

/** Entry paths: the independent root is user-supplied and verified against real client roots. */
export function recoveryEntryPaths({ recoveryRoot, userDataPath, orcaHome, installDir }) {
  const check = resolveRecoveryPaths({ recoveryRoot, userDataPath, orcaHome, installDir })
  if (!check.ok) {
    return { ok: false, problems: check.problems }
  }
  const root = resolve(recoveryRoot)
  return {
    ok: true,
    paths: check.paths,
    stateFile: join(root, RECOVERY_STATE_FILENAME),
    packagesDir: join(root, ROLLBACK_DIR_NAME),
    snapshotsDir: join(root, SNAPSHOT_DIR_NAME),
    guardFile: join(root, GUARD_FILE_NAME)
  }
}

/**
 * Top-level entry. `dataAdapter` must come from createDataAdapterRuntime (productionReady) or be
 * an injected test double that satisfies the same contract; missing implementation refuses.
 */
export async function runRecoveryEntry(input) {
  return runEntry(input, false)
}

async function runEntry(input, owned) {
  const {
    mode = 'run',
    targetId,
    operationId,
    session,
    token,
    confirmation,
    paths,
    host,
    dataAdapter,
    store,
    now = () => new Date().toISOString()
  } = input
  const location = recoveryEntryPaths(paths ?? {})
  if (!location.ok) {
    return { ok: false, code: 'incomplete-inventory', details: location.problems, state: null }
  }
  if (!isRecord(store) || typeof store.load !== 'function' || typeof store.save !== 'function') {
    return {
      ok: false,
      code: 'incomplete-inventory',
      details: ['No recovery state store was supplied.'],
      state: null
    }
  }
  let state
  try {
    state = await store.load(location.paths.recoveryRoot)
  } catch {
    return {
      ok: false,
      code: 'incomplete-inventory',
      details: ['Recovery progress is unreadable; refusing to guess a step.'],
      state: null
    }
  }
  if (mode === 'status') {
    const notice = historyNotice(state)
    return {
      ok: true,
      mode,
      state,
      problems: notice ? [notice] : state ? assertResumableState(state) : []
    }
  }
  if (state?.step === 'archiving') {
    if (!matchesArchiveRequest(state, input)) {
      return {
        ok: false,
        code: 'registration-unsafe',
        details: ['Recovery history must be verified for its original target.'],
        state
      }
    }
    if (!owned) {
      return withRecoveryMaintenance(input, state, (locked) => runEntry(locked, true))
    }
    state = null
  }
  const refusal = entryProblem(state, dataAdapter)
  if (refusal) {
    return refusal
  }
  const ownerResult = checkSessionOwner(state, { mode, session, operationId, token, confirmation })
  if (ownerResult) {
    return ownerResult
  }
  if (host?.store && nextOfficialRequest(state, input)) {
    if (!owned) {
      return withRecoveryMaintenance(input, state, (locked) => runEntry(locked, true))
    }
    const problem = await nextOfficialProblem(state, location.paths, dataAdapter, host)
    if (problem) {
      return { ok: false, code: 'registration-unsafe', details: [problem], state }
    }
    state = null
  }
  if (
    !owned &&
    host?.store &&
    ((mode === 'run' &&
      ['previousFork', 'official'].includes(targetId) &&
      !['succeeded', 'failed'].includes(state?.result)) ||
      (mode === 'cancel' &&
        !state?.intent &&
        (state?.result === 'in-progress' || hasPausedRefusal(state))))
  ) {
    return withRecoveryMaintenance(input, state, (locked) => runEntry(locked, true))
  }
  if (mode === 'cancel') {
    return cancelEntry({
      state,
      paths: location.paths,
      owned,
      pendingDigest: input.pendingDigest,
      host,
      dataAdapter,
      store,
      now
    })
  }
  if (mode !== 'run') {
    return {
      ok: false,
      code: 'incomplete-inventory',
      details: [`Unknown recovery mode ${mode}.`],
      state
    }
  }
  return resumeOrStart({
    state,
    targetId,
    confirmation,
    session,
    operationId,
    now,
    location,
    dataAdapter,
    host,
    store,
    mode
  })
}

async function resumeOrStart({
  state,
  targetId,
  confirmation,
  session,
  operationId,
  now,
  location,
  dataAdapter,
  host,
  store,
  mode
}) {
  if (!['official', 'previousFork'].includes(targetId)) {
    return {
      ok: false,
      code: 'package-untrusted',
      details: [`Unknown recovery target ${targetId}.`],
      state
    }
  }
  if (
    state?.result === 'refused' &&
    !state.suspension &&
    state.attempts?.switch === 0 &&
    !confirmation &&
    state.operationId !== operationId
  ) {
    state = null
  }
  if (!state && confirmation) {
    return {
      ok: false,
      code: 'incomplete-inventory',
      details: ['No matching confirmation transaction.']
    }
  }
  if (!state) {
    state = {
      ...initialState({
        operationId: operationId ?? randomUUID(),
        targetId,
        createdAt: now(),
        paths: location.paths
      }),
      session: session ?? randomUUID()
    }
  }
  const problems = assertResumableState(state)
  if (
    problems.length > 0 ||
    state.targetId !== targetId ||
    Object.keys(location.paths).some((key) => location.paths[key] !== state.paths[key])
  ) {
    return {
      ok: false,
      code: 'incomplete-inventory',
      details: [
        ...problems,
        ...(state.targetId !== targetId ? ['Target differs from the resumable transaction.'] : [])
      ],
      state
    }
  }
  const result = await runRecoveryTransaction({
    state,
    adapter: dataAdapter,
    host,
    input: {
      confirmation,
      collectChecks: collectProductionBusinessChecks,
      reload: () => store.load(location.paths.recoveryRoot),
      checkpoint: (current) => store.save(location.paths.recoveryRoot, current)
    },
    now
  })
  if (result.outcome?.ok !== true) {
    if (
      state.step !== 'restartcheck' &&
      evidenceDigest(result.state) !== evidenceDigest(state) &&
      (result.state?.suspension ||
        result.state?.attempts?.switch ||
        result.outcome.code === 'confirmation-required')
    ) {
      await store.save(location.paths.recoveryRoot, result.state)
    }
    return { ...result.outcome, actions: result.actions, state: result.state, mode }
  }
  return finishSwitch({ result, host, location, dataAdapter, store, mode })
}

async function finishSwitch({ result, host, location, dataAdapter, store, mode }) {
  // After the single switch, formally issue and re-verify the release that lets startup work resume.
  const checkWriters = async () => (await host.checkWriters(location.paths)).ok === true
  const complete = await dataAdapter.verifyCompletedReceipt?.({
    paths: location.paths,
    operationId: result.state.operationId,
    token: result.state.suspension?.token,
    expectedBuildId: result.state.target.version,
    intentDigest: evidenceDigest(result.state.intent)
  })
  const issued =
    complete?.ok === true
      ? complete
      : await dataAdapter.issueVerifiedRelease({
          operationId: result.state.operationId,
          token: result.state.suspension?.token,
          expectedBuildId: result.state.target.version,
          userDataPath: location.paths.userDataPath,
          recoveryRoot: location.paths.recoveryRoot,
          orcaHome: location.paths.orcaHome,
          checkWriters,
          businessChecksPassed: result.state.step === 'done' && result.state.result === 'succeeded'
        })
  if (issued?.ok !== true) {
    return {
      ok: false,
      code: 'restart-check-failed',
      details: [`Formal release was not issued: ${issued?.reason ?? 'unknown'}`],
      actions: result.actions,
      state: await store.load(location.paths.recoveryRoot),
      mode
    }
  }
  const verification = {
    operationId: result.state.operationId,
    token: result.state.suspension?.token,
    checkWriters,
    intentDigest: evidenceDigest(result.state.intent),
    expectedBuildId: result.state.target.version,
    userDataPath: location.paths.userDataPath,
    recoveryRoot: location.paths.recoveryRoot,
    orcaHome: location.paths.orcaHome
  }
  const verified = await dataAdapter.verifyIssuedRelease(verification)
  if (verified?.ok !== true) {
    return {
      ok: false,
      code: 'restart-check-failed',
      details: [`Formal release failed re-verification: ${verified?.reason ?? 'unknown'}`],
      actions: result.actions,
      state: await store.load(location.paths.recoveryRoot),
      mode
    }
  }
  try {
    await publishVerifiedRecovery(result.state, verification, host, store, dataAdapter)
  } catch {
    return {
      ok: false,
      code: 'restart-check-failed',
      details: ['Unable to persist the verified terminal record.'],
      state: await store.load(location.paths.recoveryRoot),
      mode
    }
  }
  return { ...result.outcome, actions: result.actions, state: result.state, mode }
}

export {
  ORCAB_DISPLAY_NAME,
  FORK_INSTALLER_NAME,
  OFFICIAL_REPOSITORY,
  FORK_REPOSITORY,
  createDataAdapterRuntime
}
