// D3: operationId / trusted-state mismatch diagnosis, before any token is generated.

import type {
  RecoveryConfirmation,
  RecoveryOutcome,
  RecoveryStatus,
  RunRecoveryUIOptions
} from './types'

export type ConfirmationUIState = { status: RecoveryStatus | null; outcome: RecoveryOutcome | null }

/** D3: operationId / trusted-state mismatches are diagnosed before any token is generated. */
export function confirmationPreconditions(
  options: RunRecoveryUIOptions,
  state: ConfirmationUIState
): { ok: boolean; reasons: string[] } {
  const confirmation = state.outcome?.confirmation
  const status = state.status
  const reasons: string[] = []
  if (!options.buildConfirmation) {
    reasons.push('安装组未注入 buildConfirmation（后端确认令牌构造器）。')
  }
  if (!confirmation) {
    reasons.push('后端未返回 confirmation-required 的确认数据。')
  }
  if (!status) {
    reasons.push('后端未提供可信的恢复事务状态（status.state）。')
  }
  if (!status?.operationId) {
    reasons.push('后端状态缺少 operationId，无法把确认令牌绑定到本次事务。')
  }
  if (confirmation && confirmation.targetId !== status?.targetId && status?.targetId) {
    reasons.push('确认数据的 targetId 与后端状态不一致。')
  }
  if (!confirmation?.sealId) {
    reasons.push('后端确认数据缺少 sealId（最新数据封存）。')
  }
  if (!confirmation?.snapshotId) {
    reasons.push('后端确认数据缺少 snapshotId（恢复点）。')
  }
  return { ok: reasons.length === 0, reasons }
}

export function buildConfirmation(
  options: RunRecoveryUIOptions,
  state: ConfirmationUIState
): RecoveryConfirmation | null {
  const confirmation = state.outcome?.confirmation
  const status = state.status
  if (!confirmation || !status || !options.buildConfirmation) {
    return null
  }
  const operationId = status.operationId
  if (!operationId || !confirmation.sealId || !confirmation.snapshotId) {
    return null
  }
  const built = options.buildConfirmation({
    targetId: confirmation.targetId,
    operationId,
    acknowledgedAt: (options.now ?? (() => new Date().toISOString()))(),
    snapshotId: confirmation.snapshotId,
    differencesHash: confirmation.differencesHash,
    targetVersion: confirmation.targetVersion,
    sealId: confirmation.sealId
  })
  if (!built || built.explicit !== true) {
    return null
  }
  return built.differencesHash === confirmation.differencesHash &&
    built.sealId === confirmation.sealId &&
    built.snapshotId === confirmation.snapshotId
    ? built
    : null
}
