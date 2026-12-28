// Pure view-model: text shown to the operator comes from backend-reported values only.

import {
  RECOVERY_UI_TITLE,
  type RecoveryDialogAction,
  type RecoveryDialogRequest,
  type RecoverySnapshot,
  type RecoveryStatus,
  type RecoveryTargetOption
} from './types'

export const UI_TITLE = RECOVERY_UI_TITLE

export function formatTime(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return '未知'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

export function availableTargets(snapshot: RecoverySnapshot): RecoveryTargetOption[] {
  return snapshot.targets.filter(
    (target) =>
      (target.id === 'official' || target.id === 'previousFork') &&
      target.verified === true &&
      !target.unavailableReason
  )
}

export function targetLines(target: RecoveryTargetOption): string[] {
  return [
    `${target.id === 'official' ? '原公版' : '上一 Orcab'}：${target.displayName} ${target.version}`,
    `备份时间：${formatTime(target.capturedAt)}`,
    `数据影响：${target.dataImpact ?? '后端未提供数据影响说明'}`,
    `校验：${target.signature}${target.sha256 ? ` · ${target.sha256}` : ''}`,
    ...(target.unavailableReason ? [`不能使用：${target.unavailableReason}`] : [])
  ]
}

export function describeStatus(status: RecoveryStatus | null): string[] {
  if (!status) {
    return ['当前没有进行中的恢复事务。']
  }
  const lines = [
    `事务状态：${status.result} · 步骤 ${status.step}`,
    ...(status.updatedAt ? [`更新时间：${formatTime(status.updatedAt)}`] : [])
  ]
  if (status.refusal) {
    lines.push(`拒绝/失败：${status.refusal.code}${status.refusal.hard ? '（不可越过）' : ''}`)
    lines.push(...status.refusal.details.map((detail) => `  ${detail}`))
  }
  return lines
}

export function chooseRequest(snapshot: RecoverySnapshot): RecoveryDialogRequest {
  const paused = snapshot.pendingCancellation
  if (paused) {
    const actions: RecoveryDialogAction[] = []
    if (paused.canCancel) {
      actions.push({ id: 'cancelPending', targetId: paused.targetId, label: '取消本次恢复' })
    }
    actions.push({ id: 'close', label: '关闭并保留暂停' })
    return {
      title: UI_TITLE,
      heading: '上次恢复仍暂停',
      body: [
        `原目标：${paused.targetId === 'official' ? '原公版' : '上一 Orcab'} ${paused.version}`,
        snapshot.status?.refusal?.code === 'registration-unsafe'
          ? '确认时无法核实唯一安装归属，已停止恢复。'
          : '上次确认未通过恢复前检查。',
        ...describeStatus(snapshot.status),
        ...(snapshot.problems ?? []),
        ...(paused.canCancel
          ? [
              '尚未写回业务资料或切换版本。取消本次恢复会保留现有资料及封存件。',
              '取消后请重新打开恢复工具，重新核对目标和数据。'
            ]
          : []),
        '关闭窗口会保留本次恢复和暂停状态。'
      ],
      actions,
      state: 'choose'
    }
  }
  const targets = availableTargets(snapshot)
  const actions: RecoveryDialogAction[] = targets.map((target) => ({
    id: 'selectTarget' as const,
    label:
      target.id === 'official'
        ? `恢复原公版 ${target.version}`
        : `恢复上一 Orcab ${target.version}`,
    targetId: target.id
  }))
  const body = [
    ...describeStatus(snapshot.status),
    ...(snapshot.problems?.length
      ? snapshot.problems.map((problem) => `前置检查：${problem}`)
      : []),
    ...(snapshot.targets.length
      ? snapshot.targets.flatMap((target) => ['', ...targetLines(target)])
      : ['', '没有可用的恢复目标；请查看后端报告的原因。']),
    '',
    '执行前将再次核对安装归属、恢复包和资料状态。取消不会切换版本。'
  ]
  actions.push({ id: 'cancel', label: '取消' })
  return { title: UI_TITLE, heading: '选择恢复目标', body, actions, state: 'choose' }
}

export function progressRequest(
  step: string,
  message: string,
  interruptible: boolean
): RecoveryDialogRequest {
  const actions: RecoveryDialogAction[] = interruptible
    ? [{ id: 'interrupt', label: '中断恢复' }]
    : []
  return {
    title: UI_TITLE,
    heading: `恢复进行中 · ${step}`,
    body: [message, '', '进度由后端事务状态提供，不显示未确认的成功。'],
    actions,
    state: 'progress'
  }
}

/** Confirmation binds snapshot id, differences hash, seal id and target version. */
export function confirmRequest(
  status: RecoveryStatus,
  target: RecoveryTargetOption
): RecoveryDialogRequest | null {
  const confirmation = status.confirmation
  if (!confirmation || !confirmation.required) {
    return null
  }
  return {
    title: UI_TITLE,
    heading: '需要明确确认快照恢复',
    body: [
      `目标：${target.displayName} ${confirmation.targetVersion}`,
      `恢复点：${confirmation.snapshotId}`,
      `最新数据封存：${confirmation.sealId}`,
      `最新记录时间：${formatTime(confirmation.newestRecordAt)}`,
      `原因：${confirmation.reason ?? '兼容性检查要求恢复配套旧快照'}`,
      '',
      '以下差异不会合并，也不会静默丢弃新记录：',
      ...confirmation.differences.map(
        (difference) => `  ${difference.path} · ${difference.kind} · ${formatTime(difference.at)}`
      ),
      `差异摘要：${confirmation.differencesHash}`,
      '',
      '状态变化后必须重新确认；拒绝或取消不会越过此条件。'
    ],
    actions: [
      { id: 'confirm', label: '明确确认恢复配套旧快照' },
      { id: 'interrupt', label: '中断恢复' },
      { id: 'cancel', label: '取消' }
    ],
    state: 'confirm',
    targetId: confirmation.targetId
  }
}

export function resultRequest(
  ok: boolean,
  headline: string,
  lines: string[]
): RecoveryDialogRequest {
  return {
    title: UI_TITLE,
    heading: ok ? '恢复完成' : '恢复未成功',
    body: [headline, ...lines],
    actions: [{ id: 'close', label: '关闭' }],
    state: ok ? 'result' : 'error'
  }
}
