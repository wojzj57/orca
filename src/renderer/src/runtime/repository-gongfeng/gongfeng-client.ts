import {
  GONGFENG_ACCOUNT_SCOPE_CAPABILITY,
  GONGFENG_GUARDED_READ_CAPABILITY,
  GONGFENG_RUNTIME_CAPABILITY,
  GONGFENG_TASK_ACTIONS_CAPABILITY,
  gongfengFailure,
  type GongfengAccountScopeResult,
  type GongfengResult,
  type GongfengRepositoryResult,
  type GongfengStatus,
  type GongfengScope,
  type GongfengProject,
  type GongfengListOptions,
  type GongfengItem,
  type GongfengPage,
  type GongfengChecks,
  type GongfengChecksIdentity,
  type GongfengTaskAction,
  type GongfengTaskDetail,
  type GongfengTaskIdentity,
  type GongfengPerson
} from '../../../../shared/gongfeng/gongfeng-contracts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parseHostAuthorityKey } from '../../../../shared/execution-host/host-authority'
import type { ForgeRepoSelector } from '../source-control/forge/forge-credential-target'
import { callRuntimeRpc } from '../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../rpc/calls/runtime-rpc-result'
import { runtimeEnvironmentCapabilityProof } from '../rpc/compatibility/runtime-capability-proof'
import { isRuntimeCompatBlockError } from '../rpc/compatibility/runtime-protocol-compat'
import { getRuntimeEnvironmentRegistration } from '../rpc/environment-revisions/runtime-environment-revision'
import type { RpcSendParams } from '../../../../shared/rpc-contract/rpc-send-params'

type Replies = {
  'gongfeng.status': GongfengStatus
  'gongfeng.project': GongfengProject
  'gongfeng.items': GongfengPage<GongfengItem>
  'gongfeng.checks': GongfengChecks
  'gongfeng.taskDetail': GongfengTaskDetail
  'gongfeng.taskUpdate': GongfengItem
  'gongfeng.taskPeople': GongfengPerson[]
}

async function call<M extends keyof Replies>(
  target: RuntimeClientTarget,
  method: M,
  params: RpcSendParams<M>,
  wakeWslDistro = false,
  background = false
): Promise<GongfengResult<Replies[M]>> {
  try {
    const registration =
      target.kind === 'environment'
        ? getRuntimeEnvironmentRegistration(target.environmentId)
        : undefined
    let proof =
      target.kind === 'environment'
        ? await runtimeEnvironmentCapabilityProof(
            target.environmentId,
            method === 'gongfeng.status'
              ? GONGFENG_RUNTIME_CAPABILITY
              : method === 'gongfeng.taskDetail' ||
                  method === 'gongfeng.taskUpdate' ||
                  method === 'gongfeng.taskPeople'
                ? GONGFENG_TASK_ACTIONS_CAPABILITY
                : GONGFENG_GUARDED_READ_CAPABILITY,
            10_000
          )
        : undefined
    // A legacy host may start WSL. Only an explicit refresh can use its original request shape.
    let legacyRefresh = false
    if (target.kind === 'environment' && proof && !proof.supported && wakeWslDistro) {
      const legacy = await runtimeEnvironmentCapabilityProof(
        target.environmentId,
        GONGFENG_RUNTIME_CAPABILITY,
        10_000
      )
      if (
        legacy.runtimeId !== proof.runtimeId ||
        legacy.pairingRevision !== proof.pairingRevision
      ) {
        return gongfengFailure('disconnected')
      }
      proof = legacy
      legacyRefresh = true
    }
    if (proof && !proof.supported) {
      return gongfengFailure('unsupported-runtime')
    }
    if (
      target.kind === 'environment' &&
      registration !== getRuntimeEnvironmentRegistration(target.environmentId)
    ) {
      return gongfengFailure('disconnected')
    }
    const readParams = wakeWslDistro && !legacyRefresh ? { ...params, wakeWslDistro: true } : params
    const result = await callRuntimeRpc<GongfengResult<Replies[M]>>(target, method, readParams, {
      timeoutMs: 75_000,
      background,
      expectedEnvironmentPairingRevision: proof?.pairingRevision,
      expectedEnvironmentRuntimeId: proof?.runtimeId
    })
    if (
      target.kind === 'environment' &&
      registration !== getRuntimeEnvironmentRegistration(target.environmentId)
    ) {
      return gongfengFailure('disconnected')
    }
    return result
  } catch (error) {
    return callFailure(target, error)
  }
}

function callFailure(target: RuntimeClientTarget, error: unknown) {
  if (
    isRuntimeCompatBlockError(error) ||
    (error instanceof RuntimeRpcCallError && error.code === 'method_not_found')
  ) {
    return gongfengFailure('unsupported-runtime')
  }
  if (error instanceof RuntimeRpcCallError && error.code === 'forbidden') {
    return gongfengFailure('forbidden')
  }
  if (error instanceof Error && /timed? out|timeout/i.test(error.message)) {
    return gongfengFailure('timeout')
  }
  return gongfengFailure(target.kind === 'environment' ? 'disconnected' : 'unavailable')
}

export async function getGongfengAccountScope(
  target: RuntimeClientTarget,
  params: RpcSendParams<'gongfeng.accountScope'>
): Promise<GongfengAccountScopeResult> {
  try {
    const wake = params.wakeWslDistro === true && params.scope?.kind === 'wsl'
    const readOptions = { timeoutMs: 75_000, background: !wake, wake }
    if (target.kind === 'local') {
      return await callRuntimeRpc<GongfengAccountScopeResult>(
        target,
        'gongfeng.accountScope',
        params,
        readOptions
      )
    }
    const { environmentId } = target
    const registration = getRuntimeEnvironmentRegistration(environmentId)
    const isCurrent = () => registration === getRuntimeEnvironmentRegistration(environmentId)
    const proof = await runtimeEnvironmentCapabilityProof(
      environmentId,
      GONGFENG_ACCOUNT_SCOPE_CAPABILITY,
      10_000
    )
    if (!isCurrent()) {
      return gongfengFailure('disconnected')
    }
    const options = {
      ...readOptions,
      expectedEnvironmentPairingRevision: proof.pairingRevision,
      expectedEnvironmentRuntimeId: proof.runtimeId
    }
    if (proof.supported) {
      const result = await callRuntimeRpc<GongfengAccountScopeResult>(
        target,
        'gongfeng.accountScope',
        params,
        options
      )
      return isCurrent() ? result : gongfengFailure('disconnected')
    }
    const { repo, scope } = params
    if (repo !== undefined || scope?.kind !== 'native') {
      return gongfengFailure('unsupported-runtime')
    }
    const legacy = await runtimeEnvironmentCapabilityProof(
      environmentId,
      GONGFENG_RUNTIME_CAPABILITY,
      10_000
    )
    if (
      !isCurrent() ||
      legacy.pairingRevision !== proof.pairingRevision ||
      legacy.runtimeId !== proof.runtimeId
    ) {
      return gongfengFailure('disconnected')
    }
    if (!legacy.supported) {
      return gongfengFailure('unsupported-runtime')
    }
    const result = await callRuntimeRpc<GongfengResult<GongfengStatus>>(
      target,
      'gongfeng.status',
      { scope },
      { ...options, background: true, wake: false }
    )
    if (!isCurrent()) {
      return gongfengFailure('disconnected')
    }
    return result.ok ? { ok: true, value: { scope, status: result.value } } : { ...result, scope }
  } catch (error) {
    return callFailure(target, error)
  }
}

export function getGongfengStatus(
  target: RuntimeClientTarget,
  scope: GongfengScope
): Promise<GongfengResult<GongfengStatus>> {
  return call(target, 'gongfeng.status', { scope })
}

function repositoryRead<T>(
  selector: ForgeRepoSelector,
  read: (target: RuntimeClientTarget, repo: string) => Promise<GongfengResult<T>>
): Promise<GongfengResult<T>> {
  const owner = parseHostAuthorityKey(
    selector.sourceContext?.hostId ?? selector.repoOwnerExecutionHostId
  )
  if (owner?.at !== 'local') {
    return Promise.resolve(gongfengFailure('unsupported-scope'))
  }
  const id = (selector.sourceContext?.repoId ?? selector.repoId)?.trim()
  if (!id) {
    return Promise.resolve(gongfengFailure('invalid-input'))
  }
  return read(
    owner.endpoint.kind === 'environment' ? owner.endpoint : { kind: 'local' },
    `id:${id}`
  )
}

export function getGongfengProject(
  selector: ForgeRepoSelector,
  wakeWslDistro = false
): Promise<GongfengRepositoryResult<GongfengProject>> {
  return repositoryRead(selector, (target, repo) =>
    call(target, 'gongfeng.project', { repo }, wakeWslDistro)
  )
}

export function listGongfengItems(
  selector: ForgeRepoSelector,
  options: GongfengListOptions,
  wakeWslDistro = false
): Promise<GongfengRepositoryResult<GongfengPage<GongfengItem>>> {
  return repositoryRead(selector, (target, repo) =>
    call(target, 'gongfeng.items', { ...options, repo }, wakeWslDistro)
  )
}

export function getGongfengChecks(
  selector: ForgeRepoSelector,
  identity: GongfengChecksIdentity,
  wakeWslDistro = false,
  background = false
): Promise<GongfengResult<GongfengChecks>> {
  return repositoryRead(selector, (target, repo) =>
    call(target, 'gongfeng.checks', { ...identity, repo }, wakeWslDistro, background)
  )
}

export function getGongfengTaskDetail(
  selector: ForgeRepoSelector,
  identity: GongfengTaskIdentity,
  wakeWslDistro = false,
  includeComments = true,
  includeSource = includeComments
): Promise<GongfengResult<GongfengTaskDetail>> {
  return repositoryRead(selector, (target, repo) =>
    call(
      target,
      'gongfeng.taskDetail',
      { repo, identity, includeComments, includeSource },
      wakeWslDistro
    )
  )
}

export function searchGongfengTaskPeople(
  selector: ForgeRepoSelector,
  identity: GongfengTaskIdentity,
  query: string
): Promise<GongfengResult<GongfengPerson[]>> {
  return repositoryRead(selector, (target, repo) =>
    call(target, 'gongfeng.taskPeople', { repo, identity, query })
  )
}

export function updateGongfengTask(
  selector: ForgeRepoSelector,
  identity: GongfengTaskIdentity,
  action: GongfengTaskAction
): Promise<GongfengResult<GongfengItem>> {
  return repositoryRead(selector, (target, repo) =>
    call(target, 'gongfeng.taskUpdate', { repo, identity, action })
  )
}
