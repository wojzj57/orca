// Dialog authorization minting and strict verdict interpretation. Pure logic, no processes.

import { randomUUID } from 'node:crypto'
import type {
  RecoveryDialogRequest,
  RecoveryDialogResponse,
  RecoverySubmitAuthorization,
  RecoveryTargetId
} from './types'

export function mintAuthorization(
  kind: RecoverySubmitAuthorization['kind'],
  targetId: RecoveryTargetId,
  request: RecoveryDialogRequest
): RecoverySubmitAuthorization | null {
  const context = request.context
  if (
    (kind === 'selectTarget' || kind === 'cancelPending') &&
    request.state === 'choose' &&
    context?.selectionId &&
    context.stateFingerprint
  ) {
    return {
      nonce: randomUUID(),
      kind,
      targetId,
      selectionId: context.selectionId,
      stateFingerprint: context.stateFingerprint
    }
  }
  if (kind === 'cancelPending') {
    return null
  }
  if (
    !context ||
    typeof context.operationId !== 'string' ||
    !context.operationId ||
    typeof context.stateFingerprint !== 'string' ||
    !context.stateFingerprint
  ) {
    return null
  }
  const base = {
    nonce: randomUUID(),
    kind,
    targetId,
    operationId: context.operationId,
    stateFingerprint: context.stateFingerprint
  }
  if (kind === 'confirm') {
    if (
      typeof context.snapshotId !== 'string' ||
      typeof context.differencesHash !== 'string' ||
      typeof context.sealId !== 'string'
    ) {
      return null
    }
    return {
      ...base,
      snapshotId: context.snapshotId,
      differencesHash: context.differencesHash,
      sealId: context.sealId
    }
  }
  return base
}

/** Only one authorization may be consumed, and only against the request that minted it. */
export function consumeAuthorization(
  response: RecoveryDialogResponse,
  request: RecoveryDialogRequest
): RecoverySubmitAuthorization | null {
  const authorization = response.authorization
  if (
    response.kind !== 'authorize' ||
    !authorization ||
    typeof authorization.nonce !== 'string' ||
    !authorization.nonce ||
    !['selectTarget', 'confirm', 'cancelPending'].includes(authorization.kind) ||
    authorization.kind !== response.actionId ||
    (authorization.kind === 'cancelPending' &&
      (!authorization.selectionId || request.state !== 'choose')) ||
    authorization.selectionId !== request.context?.selectionId ||
    authorization.operationId !== request.context?.operationId ||
    (!authorization.operationId &&
      !(authorization.kind !== 'confirm' && authorization.selectionId)) ||
    authorization.stateFingerprint !== request.context?.stateFingerprint ||
    (authorization.kind === 'confirm' &&
      (authorization.snapshotId !== request.context?.snapshotId ||
        authorization.differencesHash !== request.context?.differencesHash ||
        authorization.sealId !== request.context?.sealId)) ||
    !request.actions.some(
      (action) =>
        action.id === response.actionId &&
        (action.id === 'confirm' || action.targetId === authorization.targetId)
    )
  ) {
    return null
  }
  return authorization
}

/** A timed-out, failed, unknown or progress-only host response never authorizes a submit. */
export function safeDialogCancel(request: RecoveryDialogRequest): RecoveryDialogResponse {
  return request.state === 'progress'
    ? { actionId: 'interrupt', kind: 'cancel' }
    : { actionId: null, kind: 'cancel' }
}
