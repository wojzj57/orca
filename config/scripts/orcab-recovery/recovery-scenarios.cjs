// Pure, fail-closed scenario contract shared by NSIS defines, the standalone preflight and the
// rollback transaction. An operation names both the direction and the recovery target it may
// destroy or reach; no caller may substitute a bare target string for that binding.

const INSTALL_OPERATIONS = ['freshInstall', 'replaceOfficial', 'upgradeFork']
const ROLLBACK_OPERATIONS = ['rollbackOfficial', 'rollbackPreviousFork']
const OPERATIONS = [...INSTALL_OPERATIONS, ...ROLLBACK_OPERATIONS]
const RECOVERY_TARGETS = ['official', 'previousFork', 'currentFork']
const ROLLBACK_TARGETS = ['official', 'previousFork']
const PACKAGE_KINDS = { official: 'officialBaseline', previousFork: 'verifiedFork' }

const SCENARIOS = {
  freshInstall: {
    direction: 'install',
    targetId: 'currentFork',
    packageKind: null,
    registration: 'none',
    destructive: false
  },
  replaceOfficial: {
    direction: 'install',
    targetId: 'official',
    packageKind: 'officialBaseline',
    registration: 'official',
    destructive: true
  },
  upgradeFork: {
    direction: 'install',
    targetId: 'previousFork',
    packageKind: 'verifiedFork',
    registration: 'fork',
    destructive: true
  },
  rollbackOfficial: {
    direction: 'rollback',
    targetId: 'official',
    packageKind: 'officialBaseline',
    registration: 'fork',
    destructive: true
  },
  rollbackPreviousFork: {
    direction: 'rollback',
    targetId: 'previousFork',
    packageKind: 'verifiedFork',
    registration: 'fork',
    destructive: true
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The only accepted operation/target binding; unknown shapes refuse instead of guessing. */
function resolveRecoveryOperation({ operation, targetId } = {}) {
  if (typeof operation !== 'string' || !OPERATIONS.includes(operation)) {
    return { ok: false, problems: [`Unknown recovery operation ${operation ?? 'null'}.`] }
  }
  const scenario = SCENARIOS[operation]
  if (targetId !== undefined && targetId !== scenario.targetId) {
    return {
      ok: false,
      problems: [`Operation ${operation} requires target ${scenario.targetId}, got ${targetId}.`]
    }
  }
  return { ok: true, operation, targetId: scenario.targetId, ...scenario }
}

/** Selects the install scenario from the real registration inventory; unknown states refuse. */
function selectInstallOperation(registrations) {
  if (
    !Array.isArray(registrations) ||
    registrations.length !== 4 ||
    registrations.some((entry) => !isRecord(entry) || !['present', 'absent'].includes(entry.status))
  ) {
    return null
  }
  const present = registrations.filter(
    (entry) => isRecord(entry) && (entry.status === 'present' || entry.status === 'unknown')
  )
  if (present.length === 0) {
    return 'freshInstall'
  }
  if (present.length !== 1 || present[0].status !== 'present') {
    return null
  }
  if (present[0].appId === 'com.stablyai.orca') {
    return 'replaceOfficial'
  }
  return present[0].appId === 'com.wojzj57.orca' ? 'upgradeFork' : null
}

/** Registration inventory must agree with the operation before any destructive step. */
function collectScenarioProblems({ operation, targetId, registrations } = {}) {
  const resolved = resolveRecoveryOperation({ operation, targetId })
  if (!resolved.ok) {
    return resolved.problems
  }
  const problems = []
  if (!Array.isArray(registrations)) {
    return ['No registration inventory was supplied for the scenario.']
  }
  const present = registrations.filter(
    (entry) => isRecord(entry) && (entry.status === 'present' || entry.status === 'unknown')
  )
  if (present.some((entry) => entry.status === 'unknown')) {
    problems.push('An unreadable registration cannot decide the operation.')
  }
  const official = present.filter((entry) => entry.appId === 'com.stablyai.orca')
  const fork = present.filter((entry) => entry.appId === 'com.wojzj57.orca')
  if (present.length > 1 || official.length > 1 || fork.length > 1) {
    problems.push('More than one registered install cannot decide the operation.')
  }
  const expected = resolved.registration
  if (expected === 'none' && present.length !== 0) {
    problems.push('A fresh install must not replace any registered installation.')
  }
  if (expected === 'official' && (official.length !== 1 || fork.length !== 0)) {
    problems.push('Replacing the public build requires exactly one official registration.')
  }
  if (expected === 'fork' && (fork.length !== 1 || official.length !== 0)) {
    problems.push(`${operation} requires exactly one fork registration.`)
  }
  return problems
}

/** Install-direction preflight targets are exactly the two long-lived rollback packages. */
function preflightTargetFor(operation) {
  const resolved = resolveRecoveryOperation({ operation })
  return resolved.ok && resolved.direction === 'install' && resolved.targetId !== 'currentFork'
    ? resolved.targetId
    : null
}

function operationForRollbackTarget(targetId) {
  if (targetId === 'official') {
    return 'rollbackOfficial'
  }
  if (targetId === 'previousFork') {
    return 'rollbackPreviousFork'
  }
  return null
}

module.exports = {
  INSTALL_OPERATIONS,
  OPERATIONS,
  PACKAGE_KINDS,
  RECOVERY_TARGETS,
  ROLLBACK_OPERATIONS,
  ROLLBACK_TARGETS,
  SCENARIOS,
  collectScenarioProblems,
  operationForRollbackTarget,
  preflightTargetFor,
  resolveRecoveryOperation,
  selectInstallOperation
}
