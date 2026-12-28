// Thin interactive UI for the standalone Orcab recovery program.
// Only calls the injected restricted operations; never runs commands, loads external code,
// accepts user-supplied paths/adapters or claims success without a backend ok:true.

import { buildConfirmation, confirmationPreconditions } from './confirmation-gate'
import { consume, dialogContext, isCancellation, stateFingerprint } from './ui-state'
import type {
  RecoveryConfirmation,
  RecoveryDialogRequest,
  RecoveryDialogResponse,
  RecoveryOutcome,
  RecoveryProgressEvent,
  RecoverySnapshot,
  RecoveryStatus,
  RecoveryTargetId,
  RecoveryTargetOption,
  RecoveryUIResult,
  RunRecoveryUIOptions
} from './types'
import {
  availableTargets,
  chooseRequest,
  confirmRequest,
  describeStatus,
  progressRequest,
  resultRequest,
  targetLines
} from './view-model'

export * from './types'
export { fingerprintOf } from './ui-state'
export * from './view-model'

type UIState = {
  steps: RecoveryProgressEvent[]
  snapshot: RecoverySnapshot
  outcome: RecoveryOutcome | null
  targetId: RecoveryTargetId | null
  confirmation: RecoveryConfirmation | null
  status: RecoveryStatus | null
  authorizations: Set<string>
  /** Fingerprint of the trusted backend state on which a submit was last authorized. */
  fingerprint: string
}

function failClosed(reason: string, steps: RecoveryProgressEvent[]): RecoveryUIResult {
  return { ok: false, reason, steps }
}

function emit(options: RunRecoveryUIOptions, state: UIState, event: RecoveryProgressEvent): void {
  state.steps.push(event)
  options.operations.progress?.(event)
}

function reasons(outcome: RecoveryOutcome | null): string[] {
  if (!outcome) {
    return ['后端没有返回结果。']
  }
  return outcome.details?.length ? outcome.details : [outcome.code ?? '后端未说明原因。']
}

function backendStatus(
  outcome: RecoveryOutcome,
  snapshotStatus: RecoveryStatus | null
): RecoveryStatus | null {
  return outcome.state ?? snapshotStatus
}

function cancelled(
  options: RunRecoveryUIOptions,
  state: UIState,
  message: string
): Promise<RecoveryUIResult> {
  return (async () => {
    const outcome = await safeCancel(options, state)
    emit(options, state, { step: 'cancelled', message, outcome })
    return failClosed(message, state.steps)
  })()
}

async function cancelPending(
  options: RunRecoveryUIOptions,
  state: UIState,
  request: RecoveryDialogRequest
): Promise<RecoveryUIResult> {
  const reply = await options.dialog.show(request).catch(() => null)
  const selectionId = state.snapshot.selectionId
  if (
    !selectionId ||
    !reply ||
    !state.snapshot.pendingCancellation?.canCancel ||
    !consume(state, request, reply, 'cancelPending')
  ) {
    return failClosed('未撤销原操作，恢复仍暂停。', state.steps)
  }
  const outcome = await options.operations.cancel({ selectionId }).catch(() => null)
  const message = outcome?.ok
    ? '已取消本次恢复，资料和封存件均已保留。请重新打开恢复工具并选择目标。'
    : '未能核实取消条件，请保留恢复记录并重新核对。'
  const notice = resultRequest(!!outcome?.ok, message, outcome?.ok ? [] : reasons(outcome))
  await options.dialog
    .show({ ...notice, heading: outcome?.ok ? '已取消本次恢复' : '未能取消恢复' })
    .catch(() => null)
  emit(options, state, { step: outcome?.ok ? 'cancelled' : 'idle', message, outcome })
  return failClosed(message, state.steps)
}

async function confirmTarget(
  options: RunRecoveryUIOptions,
  state: UIState,
  request: RecoveryDialogRequest,
  response: RecoveryDialogResponse,
  activeTarget: RecoveryTargetOption
): Promise<RecoveryUIResult | null> {
  const authorization = consume(state, request, response, 'confirm')
  if (response.actionId !== 'confirm' || !authorization || !options.buildConfirmation) {
    return cancelled(options, state, '缺少有效的确认授权或后端确认令牌构造器。')
  }
  const check = confirmationPreconditions(options, state)
  if (!check.ok) {
    await options.dialog
      .show(resultRequest(false, '无法生成明确确认令牌。', check.reasons))
      .catch(() => null)
    return failClosed(check.reasons.join(' '), state.steps)
  }
  const built = buildConfirmation(options, state)
  if (!built) {
    await options.dialog
      .show(
        resultRequest(false, '无法生成明确确认令牌。', [
          '后端确认令牌构造器未返回绑定当前状态的令牌。'
        ])
      )
      .catch(() => null)
    return failClosed('后端确认令牌构造器未返回有效令牌。', state.steps)
  }
  state.confirmation = built
  const confirmed = await submit(options, activeTarget.id, built)
  if (!confirmed) {
    return failClosed('确认后的恢复后端调用失败。', state.steps)
  }
  return applyOutcome(options, state, confirmed, activeTarget)
}

/** Runs the modal loop. Every screen and every result is derived from backend data. */
export async function runRecoveryUI(options: RunRecoveryUIOptions): Promise<RecoveryUIResult> {
  const maxIterations = options.maxIterations ?? 16
  const state: UIState = {
    steps: [],
    snapshot: { targets: [], status: null, problems: [] },
    outcome: null,
    targetId: null,
    confirmation: null,
    status: null,
    authorizations: new Set(),
    fingerprint: ''
  }
  if (
    !options.operations ||
    typeof options.operations.snapshot !== 'function' ||
    typeof options.operations.run !== 'function' ||
    typeof options.operations.cancel !== 'function' ||
    !options.dialog ||
    typeof options.dialog.show !== 'function'
  ) {
    return failClosed('界面缺少受限恢复操作或对话框宿主。', state.steps)
  }
  try {
    state.snapshot = await options.operations.snapshot()
  } catch {
    return failClosed('读取恢复状态失败。', state.steps)
  }
  if (!state.snapshot || !Array.isArray(state.snapshot.targets)) {
    return failClosed('后端没有提供恢复目标清单。', state.steps)
  }
  state.status = state.snapshot.status
  state.fingerprint = stateFingerprint(state)

  let activeTarget: RecoveryTargetOption | null = null
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const next = activeTarget ? nextRequest(state, activeTarget) : chooseRequest(state.snapshot)
    const request: RecoveryDialogRequest = { ...next, context: dialogContext(state) }
    if (request.state === 'choose' && state.snapshot.pendingCancellation) {
      return cancelPending(options, state, request)
    }
    // No available targets has a real prompt and a real exit path, with no submit.
    if (request.state === 'choose' && availableTargets(state.snapshot).length === 0) {
      const shown = await options.dialog.show(request).catch(() => null)
      emit(options, state, {
        step: 'cancelled',
        message: shown
          ? '没有可用的恢复目标，已按用户操作退出。'
          : '没有可用的恢复目标，对话框未响应。'
      })
      return failClosed('没有可用的恢复目标；请查看后端报告的原因。', state.steps)
    }
    // A confirm screen with no trusted operation id / state cannot mint an authorization; show the diagnosis and stop.
    if (request.state === 'confirm' && !request.context?.operationId) {
      const reasonsForOperator = ['后端状态缺少 operationId，无法把确认令牌绑定到本次事务。']
      await options.dialog
        .show(resultRequest(false, '无法生成明确确认令牌。', reasonsForOperator))
        .catch(() => null)
      return failClosed(reasonsForOperator.join(' '), state.steps)
    }
    let response: RecoveryDialogResponse | null
    try {
      response = await options.dialog.show(request)
    } catch {
      return failClosed('对话框显示失败。', state.steps)
    }
    const actionId = response?.actionId ?? null

    // Cancellation, informational progress, unknown or timeout responses never submit.
    if (!response || isCancellation(response)) {
      return cancelled(
        options,
        state,
        actionId === 'interrupt' ? '用户中断恢复，未继续切换。' : '已取消，未执行任何系统变更。'
      )
    }
    if (request.state === 'choose') {
      const authorization = consume(state, request, response, 'selectTarget')
      if (actionId !== 'selectTarget' || !response.targetId || !authorization) {
        return cancelled(options, state, '未选择有效的恢复目标，已取消。')
      }
      const picked = availableTargets(state.snapshot).find((item) => item.id === response.targetId)
      if (!picked || authorization.targetId !== picked.id) {
        return cancelled(options, state, '所选目标不是后端报告的可用目标，已取消。')
      }
      activeTarget = picked
      state.targetId = picked.id
      emit(options, state, { step: 'idle', message: `提交目标 ${picked.id}`, outcome: null })
      const outcome = await submit(options, picked.id, undefined, authorization.selectionId)
      if (!outcome) {
        return failClosed('恢复后端调用失败。', state.steps)
      }
      const settled = await applyOutcome(options, state, outcome, picked)
      if (settled) {
        return settled
      }
      continue
    }
    if (request.state === 'confirm') {
      const settled = await confirmTarget(options, state, request, response, activeTarget!)
      if (settled) {
        return settled
      }
      continue
    }
    if (request.state === 'progress') {
      continue
    }
    return cancelled(options, state, '界面到达未知状态，已取消。')
  }
  return failClosed('界面状态轮次超限，已停止。', state.steps)
}

/** One authorization, one backend submit. No authorization means no call. */
async function submit(
  options: RunRecoveryUIOptions,
  targetId: RecoveryTargetId,
  confirmation?: RecoveryConfirmation,
  selectionId?: string
): Promise<RecoveryOutcome | null> {
  try {
    return await options.operations.run({
      targetId,
      ...(selectionId ? { selectionId } : {}),
      ...(confirmation ? { confirmation } : {})
    })
  } catch {
    return null
  }
}

async function applyOutcome(
  options: RunRecoveryUIOptions,
  state: UIState,
  outcome: RecoveryOutcome,
  target: RecoveryTargetOption
): Promise<RecoveryUIResult | null> {
  state.outcome = outcome
  state.status = backendStatus(outcome, state.status)
  // A new backend state invalidates every previously minted authorization.
  state.fingerprint = stateFingerprint(state)
  emit(options, state, {
    step: state.status?.step ?? 'idle',
    message: outcome.ok ? '后端报告恢复完成。' : `后端报告：${outcome.code ?? '未完成'}`,
    outcome
  })
  if (outcome.ok === true && !outcome.code) {
    await options.dialog
      .show(resultRequest(true, '后端确认恢复完成。', targetLines(target)))
      .catch(() => null)
    return { ok: true, reason: '后端确认恢复完成。', steps: state.steps }
  }
  if (outcome.hard === true || (outcome.ok === true && outcome.code)) {
    await options.dialog
      .show(resultRequest(false, '恢复条件未满足，拒绝条件不可越过。', reasons(outcome)))
      .catch(() => null)
    return failClosed(`后端拒绝：${outcome.code ?? '拒绝条件'}`, state.steps)
  }
  return null
}

function nextRequest(state: UIState, target: RecoveryTargetOption): RecoveryDialogRequest {
  const outcome = state.outcome
  if (!outcome) {
    return progressRequest(target.id, '等待恢复后端响应。', true)
  }
  if (outcome.code === 'confirmation-required' && outcome.confirmation) {
    state.confirmation = null
    const status: RecoveryStatus = {
      step: state.status?.step ?? 'confirmation',
      result: state.status?.result ?? 'in-progress',
      operationId: state.status?.operationId,
      targetId: state.status?.targetId,
      confirmation: outcome.confirmation
    }
    return (
      confirmRequest(status, target) ??
      resultRequest(false, '确认数据不完整，不能越过。', reasons(outcome))
    )
  }
  if (state.confirmation && !outcome.ok) {
    state.confirmation = null
    return resultRequest(false, '恢复未完成，需重新确认。', [
      ...reasons(outcome),
      ...describeStatus(state.status)
    ])
  }
  return resultRequest(false, '恢复未完成。', [
    ...reasons(outcome),
    ...describeStatus(state.status)
  ])
}

async function safeCancel(
  options: RunRecoveryUIOptions,
  state: UIState
): Promise<RecoveryOutcome | null> {
  if (!state.outcome && state.snapshot.selectionId) {
    return null
  }
  try {
    const outcome = await options.operations.cancel()
    state.outcome = outcome
    return outcome
  } catch {
    return null
  }
}
