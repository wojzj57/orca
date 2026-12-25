// Offline recovery orchestration: a fail-closed, resumable transaction with exactly one
// destructive step. Every gate is an injected host port; no boolean can stand in for evidence,
// and no unimplemented or refused adapter step can be treated as success.

import { releaseLane } from './windows-install-registry.mjs'
import { buildConfirmationToken } from './offline-package.mjs'
import { callAdapter } from './recovery-transaction-results.mjs'
import { runRecoveryTransaction } from './recovery-transaction.mjs'

export const RECOVERY_SCHEMA_VERSION = 1
export const RECOVERY_STATE_FILENAME = 'recovery-state.json'
export const STEPS = [
  'registercheck',
  'packageverify',
  'suspend',
  'recoveryPoint',
  'compatibility',
  'confirmation',
  'switch',
  'restartcheck',
  'done'
]

const HARD_REFUSALS = new Set([
  'incomplete-inventory',
  'registration-unsafe',
  'package-untrusted',
  'quiescence-unproven',
  'adapter-missing',
  'adapter-failed',
  'recovery-point-failed',
  'compatibility-refused',
  'insufficient-space'
])

export function isHardRefusal(code) {
  return HARD_REFUSALS.has(code)
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function collectAdapterProblems(adapter) {
  const problems = []
  const methods = [
    'precheckAndSuspend',
    'createAndVerifyRecoveryPoint',
    'evaluateCompatibility',
    'restoreWithConfirmation',
    'verifyAfterRestart',
    'evaluatePublicRestore'
  ]
  if (!isRecord(adapter)) {
    return methods.map((name) => `Data adapter is missing ${name}.`)
  }
  for (const name of methods) {
    if (typeof adapter[name] !== 'function') {
      problems.push(`Data adapter is missing ${name}.`)
    }
  }
  if (adapter.productionReady !== true) {
    problems.push('Data adapter is not the production implementation.')
  }
  return problems
}

/** Explicit paths only; a manifest never supplies an absolute path the entry would trust. */
export function resolveRecoveryPaths({ recoveryRoot, userDataPath, orcaHome, installDir }) {
  const paths = { recoveryRoot, userDataPath, orcaHome, installDir }
  const problems = []
  for (const [name, value] of Object.entries(paths)) {
    if (typeof value !== 'string' || value.length === 0 || !/^[a-z]:[\\/]/i.test(value)) {
      problems.push(`${name} must be an explicit absolute Windows path.`)
    }
    if (typeof value === 'string' && value.includes('\0')) {
      problems.push(`${name} contains a NUL byte.`)
    }
  }
  const root =
    typeof recoveryRoot === 'string'
      ? recoveryRoot.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
      : ''
  const forbidden = [userDataPath, orcaHome, installDir]
    .filter((value) => typeof value === 'string')
    .map((value) => value.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase())
  if (root && forbidden.some((base) => root === base || root.startsWith(`${base}\\`))) {
    problems.push(
      'The independent recovery entry must live outside user data, .orca home and the install dir.'
    )
  }
  return { ok: problems.length === 0, problems, paths }
}

export const HOST_PORTS = [
  'inspectRegistrations',
  'verifyPackages',
  'collectQuiescence',
  'verifyTargetFirstLaunch',
  'checkSpace',
  'sealLatestData',
  'applySwitch'
]

export function collectHostProblems(host) {
  return HOST_PORTS.filter((name) => typeof host?.[name] !== 'function').map(
    (name) => `Recovery host is missing ${name}.`
  )
}

export function initialState({ operationId, targetId, createdAt, paths, target }) {
  return {
    schemaVersion: RECOVERY_SCHEMA_VERSION,
    operationId,
    targetId,
    target: target ?? null,
    createdAt,
    updatedAt: createdAt,
    step: 'registercheck',
    result: 'in-progress',
    refusal: null,
    attempts: { switch: 0 },
    suspension: null,
    recoveryPoint: null,
    compatibility: null,
    confirmation: null,
    seal: null,
    paths
  }
}

export function assertResumableState(state) {
  if (!isRecord(state) || state.schemaVersion !== RECOVERY_SCHEMA_VERSION) {
    return ['Recovery state has an unsupported schema version.']
  }
  const problems = []
  if (typeof state.operationId !== 'string' || !state.operationId) {
    problems.push('Recovery state has no operation id.')
  }
  if (!STEPS.includes(state.step)) {
    problems.push('Recovery state has an unknown step.')
  }
  if (!isRecord(state.paths)) {
    problems.push('Recovery state has no explicit paths.')
  }
  if (!['in-progress', 'succeeded', 'refused', 'failed'].includes(state.result)) {
    problems.push('Recovery state has an unknown result.')
  }
  if ((state.attempts?.switch ?? 0) > 1) {
    problems.push('Recovery state records more than one switch attempt.')
  }
  return problems
}

/** A port result is evidence only when it is exactly {ok:true,...} with a checkedAt time. */
export async function cancelRecovery({ state, adapter, now = () => new Date().toISOString() }) {
  const problems = assertResumableState(state)
  if (problems.length > 0) {
    return { state, ok: false, reason: problems.join(' ') }
  }
  if (state.result === 'succeeded') {
    return { state, ok: false, reason: 'A completed recovery cannot be cancelled.' }
  }
  if (state.suspension?.token && typeof adapter?.releaseSuspension === 'function') {
    const result = await callAdapter(adapter, 'releaseSuspension', {
      operationId: state.operationId,
      token: state.suspension.token,
      paths: state.paths
    })
    if (!result.ok) {
      return { state, ok: false, reason: result.details.join(' ') }
    }
  }
  const at = now()
  return {
    state: {
      ...state,
      result: 'refused',
      step: 'done',
      suspension: null,
      updatedAt: at,
      refusal: { code: 'cancelled', details: ['Cancelled by the operator.'], hard: false, at }
    },
    ok: true,
    reason: null
  }
}

/** Resuming after power loss re-enters with recoveryPoint.id; no new switch attempt is invented. */
export function resumeInput(state, input) {
  return { ...input, resumeFromId: state.recoveryPoint?.id ?? null }
}

export function buildConfirmation({
  targetId,
  operationId,
  acknowledgedAt,
  snapshotId,
  differencesHash,
  targetVersion,
  sealId
}) {
  return {
    explicit: true,
    snapshotId,
    targetId,
    targetVersion,
    acknowledgedAt,
    differencesHash,
    sealId,
    token: buildConfirmationToken({ targetId, operationId, acknowledgedAt })
  }
}

export { releaseLane, runRecoveryTransaction }
