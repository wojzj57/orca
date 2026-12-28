// Pure precondition gate for the offline recovery switch. Imported by the transaction engine;
// no filesystem, registry, process or network access.

import {
  ORCAB_DISPLAY_NAME,
  collectRegistrationProblems,
  resolveReplacementSource
} from './windows-install-registry.mjs'
import {
  buildRecoveryTargets,
  collectRollbackInventoryProblems,
  expectedDisplayName
} from './offline-package.mjs'
import { collectAdapterProblems, resolveRecoveryPaths } from './recovery-contract.mjs'

const OFFICIAL_APP_ID = 'com.stablyai.orca'

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function inspectRollbackSource({ registrations, installDir, runningIdentity }) {
  const problems = []
  const registrationProblems = collectRegistrationProblems({
    registrations,
    installDir,
    runningIdentity
  })
  if (registrationProblems.length > 0) {
    problems.push(...registrationProblems.map((problem) => `registration-unsafe: ${problem}`))
  }
  const source = resolveReplacementSource(registrations, installDir)
  if (!source) {
    problems.push('registration-unsafe: no single present registration owns the running install.')
  }
  if (source && (source.appId === OFFICIAL_APP_ID || source.hive !== 'HKCU')) {
    problems.push(
      'registration-unsafe: rollback requires a single current-user Orcab installation.'
    )
  }
  return { source, problems }
}

export function collectSwitchPreconditions({
  registrations,
  installDir,
  runningIdentity,
  packages,
  quiescence,
  targetFirstLaunch,
  space,
  adapter,
  paths,
  operationId,
  targetId,
  currentVersion,
  requiredKinds
}) {
  const { source, problems } = inspectRollbackSource({ registrations, installDir, runningIdentity })
  const inventoryProblems = collectRollbackInventoryProblems({
    packages,
    installedVersion: source?.appId === OFFICIAL_APP_ID ? source.displayVersion : undefined,
    currentVersion,
    requiredKinds
  })
  if (inventoryProblems.length > 0) {
    problems.push(...inventoryProblems.map((problem) => `package-untrusted: ${problem}`))
  }
  const targets = buildRecoveryTargets({ packages })
  const target = targets.find((entry) => entry.id === targetId)
  if (!target) {
    problems.push(`package-untrusted: target ${targetId} is not a verified recovery target.`)
  }
  if (
    target &&
    target.kind === 'officialBaseline' &&
    expectedDisplayName('officialBaseline') !== 'Orca'
  ) {
    problems.push('package-untrusted: official rollback must use the official name.')
  }
  if (
    target &&
    target.kind === 'verifiedFork' &&
    expectedDisplayName('verifiedFork') !== ORCAB_DISPLAY_NAME
  ) {
    problems.push('package-untrusted: fork rollback must use Orcab.')
  }
  const adapterProblems = collectAdapterProblems(adapter)
  if (adapterProblems.length > 0) {
    problems.push(...adapterProblems.map((problem) => `adapter-missing: ${problem}`))
  }
  const pathCheck = resolveRecoveryPaths(paths ?? {})
  if (!pathCheck.ok) {
    problems.push(...pathCheck.problems.map((problem) => `incomplete-inventory: ${problem}`))
  }
  collectQuiescenceProblems(quiescence, targetFirstLaunch, problems)
  if (
    !isRecord(space) ||
    space.ok !== true ||
    !Number.isSafeInteger(space.freeBytes) ||
    !Number.isSafeInteger(space.requiredBytes) ||
    space.freeBytes < space.requiredBytes ||
    space.freeBytes <= 0
  ) {
    problems.push(
      'insufficient-space: verified free space is not enough for the backup and switch.'
    )
  }
  if (typeof operationId !== 'string' || operationId.length === 0) {
    problems.push('incomplete-inventory: no operation id.')
  }
  return { ok: problems.length === 0, problems, source, target, targets }
}

function collectQuiescenceProblems(quiescence, targetFirstLaunch, problems) {
  // SuspensionHandle.provesWritersStopped is always false. Only independent scans prove quiescence.
  const q = isRecord(quiescence) ? quiescence : {}
  for (const [name, key] of [
    ['process scan', 'processesStopped'],
    ['user-data writer scan', 'writersStopped'],
    ['bot/connector scan', 'botsAndConnectorsStopped']
  ]) {
    const evidence = q[key]
    if (!isRecord(evidence) || evidence.ok !== true || typeof evidence.checkedAt !== 'string') {
      problems.push(`quiescence-unproven: ${name} supplied no verified evidence.`)
    }
  }
  if (q.suspensionAppliesToTarget !== true && q.replayFreeEvidence !== true) {
    problems.push(
      'quiescence-unproven: target does not support suspension and no replay-free recovery copy was verified.'
    )
  }
  if (
    q.replayFreeEvidence === true &&
    (!isRecord(q.replayFree) ||
      q.replayFree.ok !== true ||
      typeof q.replayFree.snapshotId !== 'string')
  ) {
    problems.push(
      'quiescence-unproven: replay-free evidence does not name a verified recovery copy.'
    )
  }
  if (
    q.suspensionAppliesToTarget === true &&
    (!isRecord(q.suspensionSupport) ||
      q.suspensionSupport.ok !== true ||
      q.suspensionSupport.scopesDeclaredSupport !== true)
  ) {
    problems.push('quiescence-unproven: no build declares sentinel-v1 suspension support.')
  }
  const launch = isRecord(targetFirstLaunch) ? targetFirstLaunch : {}
  if (
    launch.ok !== true ||
    launch.willNotReplayTasks !== true ||
    launch.willNotReplayRemoteSideEffects !== true ||
    launch.verifiedOffline !== true
  ) {
    problems.push(
      'quiescence-unproven: target first launch is not proven free of catch-up and remote side effects.'
    )
  }
}
