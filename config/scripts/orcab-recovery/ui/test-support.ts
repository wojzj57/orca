// Shared synthetic fixtures for UI interaction tests. No windows, no processes, no real data.

import type {
  RecoveryConfirmation,
  RecoveryDialogRequest,
  RecoveryDialogResponse,
  RecoveryOutcome,
  RecoverySnapshot,
  RecoveryStatus,
  RecoverySubmitAuthorization,
  RecoveryTargetOption
} from './types'

export const CAPTURED = '2026-12-20T08:00:00.000Z'

export function target(
  id: 'official' | 'previousFork',
  extra: Partial<RecoveryTargetOption> = {}
): RecoveryTargetOption {
  return {
    id,
    kind: id === 'official' ? 'officialBaseline' : 'verifiedFork',
    version: id === 'official' ? '1.4.319' : '1.4.319-b1',
    displayName: id === 'official' ? 'Orca' : 'Orcab',
    capturedAt: CAPTURED,
    signature: id === 'official' ? 'signed' : 'unsigned',
    verified: true,
    unavailableReason: null,
    dataImpact: '保留当前数据目录',
    ...extra
  }
}

export function snapshot(extra: Partial<RecoverySnapshot> = {}): RecoverySnapshot {
  return {
    targets: [target('official'), target('previousFork')],
    status: status(),
    problems: [],
    ...extra
  }
}

export function confirmation(
  extra: Partial<NonNullable<RecoveryStatus['confirmation']>> = {}
): NonNullable<RecoveryStatus['confirmation']> {
  return {
    required: true,
    snapshotId: 'rp-1',
    targetId: 'previousFork',
    targetVersion: '1.4.319-b1',
    differencesHash: 'hash-1',
    differences: [{ path: 'chats/1', kind: 'note', at: 1730000000000, delta: 'new' }],
    newestRecordAt: 1730000000000,
    sealId: 'seal-1',
    reason: 'state_changed',
    ...extra
  }
}

export function status(extra: Partial<RecoveryStatus> = {}): RecoveryStatus {
  return {
    step: 'confirmation',
    result: 'in-progress',
    operationId: 'op-1',
    targetId: 'previousFork',
    ...extra
  }
}

let nonce = 0
/** Authorization shaped exactly like the real dialog host, bound to the request's trusted context. */
export function mintAuthorization(
  kind: RecoverySubmitAuthorization['kind'],
  request: RecoveryDialogRequest,
  targetId: 'official' | 'previousFork' = 'previousFork'
): RecoverySubmitAuthorization | null {
  const context = request.context
  if (!context?.operationId || !context.stateFingerprint) {
    return null
  }
  nonce += 1
  const base = {
    nonce: `auth-${nonce}`,
    kind,
    targetId,
    operationId: context.operationId,
    stateFingerprint: context.stateFingerprint
  }
  if (kind === 'confirm') {
    if (!context.snapshotId || !context.differencesHash || !context.sealId) {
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

/** Affirmative responses carry a one-time authorization; all else is cancel or progress-only. */
export function authorize(
  request: RecoveryDialogRequest,
  actionId: 'selectTarget' | 'confirm',
  targetId?: 'official' | 'previousFork'
): RecoveryDialogResponse {
  if (actionId === 'selectTarget') {
    const action = request.actions.find(
      (entry) => entry.id === 'selectTarget' && entry.targetId === targetId
    )
    const authorization = mintAuthorization('selectTarget', request, action?.targetId ?? 'official')
    return authorization
      ? { actionId: 'selectTarget', targetId: action?.targetId, kind: 'authorize', authorization }
      : cancel()
  }
  const authorization = mintAuthorization('confirm', request, request.targetId ?? 'previousFork')
  return authorization ? { actionId: 'confirm', kind: 'authorize', authorization } : cancel()
}

/** Fake WinForms verdict text for the real createWindowsRecoveryDialog exec boundary. */
export function verdictText(
  actionId: string | null,
  targetId?: 'official' | 'previousFork'
): string {
  return JSON.stringify({
    actionId,
    kind: actionId === null ? 'progress' : undefined,
    ...(targetId ? { targetId } : {})
  })
}

export function cancel(): RecoveryDialogResponse {
  return { actionId: null, kind: 'cancel' }
}

export function progressUpdate(): RecoveryDialogResponse {
  return { actionId: null, kind: 'progress' }
}

export function interrupt(): RecoveryDialogResponse {
  return { actionId: 'interrupt', kind: 'cancel' }
}

export function close(): RecoveryDialogResponse {
  return { actionId: 'close', kind: 'cancel' }
}

export function requiredOutcome(extra: Partial<RecoveryOutcome> = {}): RecoveryOutcome {
  return {
    ok: false,
    code: 'confirmation-required',
    hard: false,
    confirmation: confirmation(),
    state: status({ confirmation: confirmation() }),
    ...extra
  }
}

export function buildConfirmation(input: {
  targetId: 'official' | 'previousFork'
  operationId: string
  acknowledgedAt: string
  snapshotId: string
  differencesHash: string
  targetVersion: string
  sealId: string
}): RecoveryConfirmation {
  return {
    explicit: true,
    snapshotId: input.snapshotId,
    targetId: input.targetId,
    targetVersion: input.targetVersion,
    acknowledgedAt: input.acknowledgedAt,
    differencesHash: input.differencesHash,
    sealId: input.sealId,
    token: `bound:${input.operationId}`
  }
}
