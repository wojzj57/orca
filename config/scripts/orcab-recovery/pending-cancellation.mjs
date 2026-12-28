import { cancelRecovery } from './recovery-engine.mjs'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { evidenceDigest, readEvidence } from './recovery-evidence.mjs'
import { inspectRollbackSource } from './recovery-switch-gate.mjs'
import { sameInstallLocation } from './windows-install-registry.mjs'

export const hasPausedRefusal = (state) => state?.result === 'refused' && !!state.suspension

function readControl(path) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  return info?.isFile() && !info.isSymbolicLink() ? readEvidence(path) : null
}

function hasCancellationEvidence(state) {
  const { target, recoveryPoint, seal, confirmation, suspension } = state
  return !(
    !hasPausedRefusal(state) ||
    !['confirmation', 'packageverify', 'suspend', 'compatibility'].includes(state.step) ||
    state.intent ||
    state.attempts?.switch !== 0 ||
    !state.operationId ||
    !state.session ||
    !suspension.token ||
    !['official', 'previousFork'].includes(state.targetId) ||
    target?.id !== state.targetId ||
    !target?.version ||
    target.version !== suspension.buildId ||
    !recoveryPoint?.verified ||
    !seal?.id ||
    !confirmation?.required ||
    confirmation.restored ||
    confirmation.sealId !== seal.id ||
    confirmation.snapshotId !== recoveryPoint.id ||
    confirmation.targetId !== state.targetId ||
    confirmation.targetVersion !== target.version
  )
}

export async function cancellationCheck(state, paths, host, registration) {
  if (!hasCancellationEvidence(state)) {
    return { problem: '无法确认操作阶段。请保留恢复记录和封存件，不要继续切换。' }
  }
  const { target, suspension } = state
  const checked = registration ?? (await host.inspectRegistrations({ paths }))
  const { source, problems } = inspectRollbackSource(checked)
  if (
    !checked.ok ||
    problems.length ||
    !source ||
    !sameInstallLocation(state.paths?.installDir, source.installLocation) ||
    ['recoveryRoot', 'userDataPath', 'orcaHome'].some(
      (key) => !sameInstallLocation(state.paths?.[key], paths[key])
    )
  ) {
    return { problem: '请先核对安装登记，确保仅有本次恢复前的 Orcab 版本，再重新打开恢复工具。' }
  }
  const root = paths.recoveryRoot
  const operation = readControl(join(root, 'orcab-operation.json'))
  const marker = readControl(join(root, 'orcab-suspension.json'))
  if (
    operation?.phase !== 'pending' ||
    operation.issuance !== undefined ||
    operation.intentDigest !== undefined ||
    operation.operationId !== state.operationId ||
    operation.token !== suspension.token ||
    operation.expectedBuildId !== target.version ||
    operation.sourceBuildId !== source.displayVersion ||
    operation.sentinelDigest !== evidenceDigest(marker) ||
    marker?.operationId !== state.operationId ||
    marker.token !== suspension.token ||
    marker.buildId !== target.version ||
    ['registration-guard.json', 'switch-guard.json', 'switch-guard.json.child'].some(
      (file) =>
        lstatSync(join(root, file), { throwIfNoEntry: false }) ||
        lstatSync(join(root, `${file}.claimed`), { throwIfNoEntry: false })
    )
  ) {
    return { problem: '暂停记录与本次恢复不符。请保留原件并核对操作记录。' }
  }
  const installed = await host.store.verifyInstalled({
    installDir: source.installLocation,
    version: source.displayVersion,
    kind: 'verifiedFork'
  })
  const quiet = await host.collectQuiescence({ paths })
  if (!installed.ok || !quiet.ok || !quiet.inventoryHash) {
    return { problem: '请核对原安装并关闭仍在使用资料的程序，再重新打开恢复工具。' }
  }
  return {
    digest: evidenceDigest({ state, source, operation, inventoryHash: quiet.inventoryHash })
  }
}

export function visibleStatus(state) {
  if (!state) {
    return null
  }
  const { step, result, operationId, targetId, updatedAt, refusal, confirmation } = state
  return { step, result, operationId, targetId, updatedAt, refusal, confirmation }
}

export function visibleOutcome(outcome) {
  const { ok, code, details, hard, confirmation, mode } = outcome
  const state = visibleStatus(outcome.state)
  if (hasPausedRefusal(outcome.state)) {
    return {
      ok,
      code,
      hard: true,
      state,
      details: [
        ...(details ?? []),
        '恢复仍暂停。请核对安装登记，重新打开恢复工具并选择“取消本次恢复”，再重新发起。'
      ]
    }
  }
  return { ok, code, details, hard, confirmation, mode, state }
}

export async function cancelEntry({
  state,
  paths,
  owned,
  pendingDigest,
  host,
  dataAdapter,
  store,
  now
}) {
  if (
    !state ||
    !state.paths ||
    ['recoveryRoot', 'userDataPath', 'orcaHome'].some((key) => state.paths[key] !== paths[key])
  ) {
    return {
      ok: false,
      code: 'incomplete-inventory',
      details: ['No recovery in progress.'],
      state: null
    }
  }
  if (pendingDigest !== undefined) {
    if (!owned || !hasPausedRefusal(state)) {
      return {
        ok: false,
        code: 'registration-unsafe',
        details: ['本次恢复的记录已变化，请重新核对。']
      }
    }
    const check = await cancellationCheck(state, paths, host)
    if (check.problem || !check.digest || check.digest !== pendingDigest) {
      return {
        ok: false,
        code: 'registration-unsafe',
        details: [check.problem ?? '资料或归属已变化，请重新核对。']
      }
    }
  }
  const result = await cancelRecovery({
    state: { ...state, paths },
    adapter: dataAdapter,
    now
  })
  if (result.ok) {
    result.state.cancelledToken = state.suspension?.token
    await store.save(paths.recoveryRoot, result.state)
  }
  return {
    ok: result.ok,
    code: result.ok ? null : 'adapter-failed',
    details: result.reason ? [result.reason] : [],
    state: result.state
  }
}
