// Offline recovery orchestration: a fail-closed, resumable transaction with exactly one
// destructive step. Every gate is an injected host port; no boolean can stand in for evidence,
// and no unimplemented or refused adapter step can be treated as success.

import { releaseLane } from './windows-install-registry.mjs'
import { buildConfirmationToken } from './offline-package.mjs'
import { callAdapter } from './recovery-transaction-results.mjs'
import { runRecoveryTransaction } from './recovery-transaction.mjs'
import { assertResumableState } from './recovery-contract.mjs'

export {
  RECOVERY_SCHEMA_VERSION,
  RECOVERY_STATE_FILENAME,
  STEPS,
  isHardRefusal,
  collectAdapterProblems,
  resolveRecoveryPaths,
  HOST_PORTS,
  collectHostProblems,
  initialState,
  assertResumableState
} from './recovery-contract.mjs'

/** A port result is evidence only when it is exactly {ok:true,...} with a checkedAt time. */
export async function cancelRecovery({ state, adapter, now = () => new Date().toISOString() }) {
  const problems = assertResumableState(state)
  if (problems.length > 0) {
    return { state, ok: false, reason: problems.join(' ') }
  }
  if (
    state.step === 'restoring' ||
    state.step === 'prepared' ||
    state.result === 'succeeded' ||
    state.attempts?.switch > 0 ||
    state.confirmation?.restored
  ) {
    return { state, ok: false, reason: 'A completed recovery cannot be cancelled.' }
  }
  if (state.suspension?.token) {
    const result = await callAdapter(adapter, 'releaseSuspension', {
      operationId: state.operationId,
      token: state.suspension.token,
      expectedBuildId: state.suspension.buildId,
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
  sealId,
  session,
  suspensionToken
}) {
  return {
    explicit: true,
    snapshotId,
    targetId,
    targetVersion,
    acknowledgedAt,
    differencesHash,
    sealId,
    ...(session && suspensionToken ? { session, operationId, suspensionToken } : {}),
    token: buildConfirmationToken({ targetId, operationId, acknowledgedAt })
  }
}

export { releaseLane, runRecoveryTransaction }
