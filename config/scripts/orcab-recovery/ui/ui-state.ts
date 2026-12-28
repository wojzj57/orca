// Trusted-state fingerprinting and one-time authorization consumption. Pure logic.

import { createHash } from 'node:crypto'
import type {
  RecoveryDialogContext,
  RecoveryDialogRequest,
  RecoveryDialogResponse,
  RecoveryOutcome,
  RecoverySnapshot,
  RecoveryStatus,
  RecoverySubmitAuthorization,
  RecoveryTargetId
} from './types'

export type UIState = {
  steps: unknown[]
  snapshot: RecoverySnapshot
  outcome: RecoveryOutcome | null
  targetId: RecoveryTargetId | null
  confirmation: unknown
  status: RecoveryStatus | null
  authorizations: Set<string>
  fingerprint: string
}

/** Fingerprint of the current trusted state; a changed state invalidates every pending authorization. */
export function stateFingerprint(state: UIState): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        status: state.status,
        outcome: state.outcome,
        snapshotStatus: state.snapshot.status,
        problems: state.snapshot.problems ?? [],
        targets: state.snapshot.targets.map((target) => ({
          id: target.id,
          version: target.version,
          capturedAt: target.capturedAt,
          sha256: target.sha256,
          verified: target.verified,
          unavailableReason: target.unavailableReason
        }))
      })
    )
    .digest('hex')
}

/** Pure fingerprint helper for tests and the integration group; same fields as the UI state hash. */
export function fingerprintOf(input: {
  status: RecoveryStatus | null
  outcome?: RecoveryOutcome | null
  snapshot?: {
    status: RecoveryStatus | null
    problems?: string[]
    targets?: {
      id: RecoveryTargetId
      version: string
      capturedAt: string
      sha256?: string
      verified: boolean
      unavailableReason: string | null
    }[]
  }
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        status: input.status,
        outcome: input.outcome ?? null,
        snapshotStatus: input.snapshot?.status ?? null,
        problems: input.snapshot?.problems ?? [],
        targets: (input.snapshot?.targets ?? []).map((target) => ({
          id: target.id,
          version: target.version,
          capturedAt: target.capturedAt,
          sha256: target.sha256,
          verified: target.verified,
          unavailableReason: target.unavailableReason
        }))
      })
    )
    .digest('hex')
}

/** Trusted context handed to the dialog host, derived only from backend-supplied state. */
export function dialogContext(state: UIState): RecoveryDialogContext {
  const confirmation = state.outcome?.confirmation
  return {
    ...(!state.outcome && state.snapshot.selectionId
      ? { selectionId: state.snapshot.selectionId }
      : state.status?.operationId
        ? { operationId: state.status.operationId }
        : {}),
    stateFingerprint: state.fingerprint,
    ...(confirmation
      ? {
          snapshotId: confirmation.snapshotId,
          differencesHash: confirmation.differencesHash,
          sealId: confirmation.sealId
        }
      : {})
  }
}

/** Only an affirmative action on this exact request, bound to the current trusted state, submits once. */
export function consume(
  state: UIState,
  request: RecoveryDialogRequest,
  response: RecoveryDialogResponse,
  expected: RecoverySubmitAuthorization['kind']
): RecoverySubmitAuthorization | null {
  const authorization = response.authorization
  if (
    response.kind !== 'authorize' ||
    !authorization ||
    authorization.kind !== expected ||
    response.actionId !== expected ||
    (expected === 'cancelPending' && !state.snapshot.selectionId) ||
    typeof authorization.nonce !== 'string' ||
    !authorization.nonce ||
    state.authorizations.has(authorization.nonce) ||
    authorization.stateFingerprint !== state.fingerprint ||
    (expected !== 'confirm' && state.snapshot.selectionId
      ? request.state !== 'choose' ||
        authorization.selectionId !== state.snapshot.selectionId ||
        request.context?.selectionId !== state.snapshot.selectionId ||
        !!authorization.operationId
      : !state.status?.operationId ||
        authorization.operationId !== state.status.operationId ||
        !!authorization.selectionId) ||
    authorization.targetId !== (expected === 'confirm' ? request.targetId : response.targetId) ||
    !request.actions.some(
      (action) =>
        action.id === response.actionId &&
        (action.id === 'confirm' || action.targetId === authorization.targetId)
    )
  ) {
    return null
  }
  if (expected === 'confirm') {
    const confirmation = state.outcome?.confirmation
    if (
      !confirmation ||
      authorization.snapshotId !== confirmation.snapshotId ||
      authorization.differencesHash !== confirmation.differencesHash ||
      authorization.sealId !== confirmation.sealId
    ) {
      return null
    }
  }
  state.authorizations.add(authorization.nonce)
  return authorization
}

export function isCancellation(response: RecoveryDialogResponse | null) {
  const actionId = response?.actionId ?? null
  return (
    actionId === 'cancel' ||
    actionId === 'close' ||
    actionId === 'interrupt' ||
    actionId === null ||
    response?.kind === 'cancel' ||
    response?.kind === 'progress' ||
    !response?.authorization
  )
}
