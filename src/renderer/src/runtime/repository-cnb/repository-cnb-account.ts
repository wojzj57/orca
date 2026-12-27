import type { Repo } from '../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  getRepoExecutionHostId,
  getRepoSshConnectionId,
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toSshExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { HostAuthority } from '../../../../shared/execution-host/host-authority'
import {
  normalizeCnbCliLocation,
  type CnbLoginEvent,
  type CnbRepositorySession
} from '../../../../shared/cnb/contracts/cnb-cli-contract'
import { CNB_ERROR_CODES } from '../../../../shared/cnb/identity/cnb-error-codes'
import { parseCnbAuthorizationUrl } from '../../../../shared/cnb/identity/cnb-device-authorization'
import {
  projectCnbSourceProjectEndpoint,
  type CnbSourceProject
} from '../../../../shared/cnb/identity/cnb-source-project'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { createRuntimeRpcAbortError } from '@/runtime/rpc/calls/abortable-runtime-environment-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { subscribeRuntimeRpc } from '@/runtime/rpc/subscriptions/runtime-rpc-subscribe'
import type { RpcMethodName } from '../../../../shared/rpc-contract/rpc-params-catalog.generated'
import { runtimeTargetForOwnerEnvironment } from '../rpc/targets/runtime-client-target'

const CNB_RPC_TIMEOUT_MS = 30_000

/** Transport to the runtime that owns this project. */
export function cnbRuntimeTargetForRepo(
  repo: Pick<Repo, 'connectionId' | 'executionHostId'>
): RuntimeClientTarget {
  const owner = parseExecutionHostId(getRepoExecutionHostId(repo))
  return runtimeTargetForOwnerEnvironment(owner?.kind === 'runtime' ? owner.environmentId : null)
}

/**
 * The owning runtime reads its own repo row to re-derive `at`; the client only names the
 * endpoint through the authenticated transport. Nested SSH ids stay in that runtime's namespace.
 */
export function cnbSourceProjectForRepo(
  target: RuntimeClientTarget,
  repo: Pick<Repo, 'id' | 'connectionId' | 'executionHostId'>
): CnbSourceProject {
  const hostId = getRepoExecutionHostId(repo)
  const parsed = parseExecutionHostId(hostId)
  const sshConnectionId = getRepoSshConnectionId(repo)
  const at: HostAuthority['at'] =
    parsed?.kind === 'ssh'
      ? parsed.id
      : sshConnectionId
        ? toSshExecutionHostId(sshConnectionId)
        : LOCAL_EXECUTION_HOST_ID
  return projectCnbSourceProjectEndpoint(target, {
    repoId: repo.id,
    authority: { endpoint: { kind: 'self' }, at }
  })
}

function call<T>(
  target: RuntimeClientTarget,
  method: RpcMethodName,
  params: unknown,
  signal?: AbortSignal
): Promise<T> {
  if (target.kind === 'environment') {
    return callRuntimeRpc<T, RpcMethodName>(target, method, params, {
      timeoutMs: CNB_RPC_TIMEOUT_MS,
      signal
    })
  }
  if (signal?.aborted) {
    return Promise.reject(createRuntimeRpcAbortError())
  }
  return new Promise<T>((resolve, reject) => {
    let handle: { unsubscribe: () => void } | undefined
    let settled = false
    const finish = (complete: () => void): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(deadline)
      signal?.removeEventListener('abort', onAbort)
      handle?.unsubscribe()
      complete()
    }
    const onAbort = (): void => finish(() => reject(createRuntimeRpcAbortError()))
    const deadline = setTimeout(
      () =>
        finish(() =>
          reject(
            Object.assign(new Error(`Runtime request timed out before ${method} completed`), {
              code: 'cnb_timeout'
            })
          )
        ),
      CNB_RPC_TIMEOUT_MS
    )
    signal?.addEventListener('abort', onAbort, { once: true })
    void window.api.runtime
      .subscribe({ method, params }, (response) => {
        finish(() => {
          if (!response.ok) {
            reject(new RuntimeRpcCallError(response, target))
            return
          }
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each caller fixes the RPC method and its result type; the local subscription returns that method's result envelope.
          resolve(response.result as T)
        })
      })
      .then((subscription) => {
        handle = subscription
        if (settled) {
          subscription.unsubscribe()
        }
      })
      .catch((error: unknown) => finish(() => reject(error)))
  })
}

export function getRepositoryCnbSession(
  target: RuntimeClientTarget,
  repo: Repo,
  signal?: AbortSignal,
  force?: boolean
): Promise<CnbRepositorySession | null> {
  return call(
    target,
    'cnb.getRepositorySession',
    {
      project: cnbSourceProjectForRepo(target, repo),
      ...(force ? { force: true } : {})
    },
    signal
  )
}

function record(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the object check above narrows untrusted RPC data to a key/value record.
  return value as Record<string, unknown>
}

function loginEvent(value: unknown): CnbLoginEvent | null {
  const event = record(value)
  if (!event) {
    return null
  }
  if (event.kind === 'started') {
    return { kind: 'started' }
  }
  if (event.kind === 'authorization') {
    const url = parseCnbAuthorizationUrl(event.url)
    return url ? { kind: 'authorization', url } : null
  }
  if (event.kind === 'failed') {
    const code = CNB_ERROR_CODES.find((candidate) => candidate === event.code)
    return code ? { kind: 'failed', code } : null
  }
  if (event.kind === 'complete') {
    const rawSession = record(event.session)
    const rawAuth = record(rawSession?.authentication)
    const rawUser = record(rawAuth?.user)
    const location = normalizeCnbCliLocation(rawSession?.location)
    if (
      location &&
      rawAuth?.state === 'signed-in' &&
      typeof rawUser?.userId === 'string' &&
      rawUser.userId.trim() &&
      typeof rawUser.username === 'string' &&
      rawUser.username.trim()
    ) {
      return {
        kind: 'complete',
        session: {
          location,
          authentication: {
            state: 'signed-in',
            user: { userId: rawUser.userId, username: rawUser.username }
          }
        }
      }
    }
  }
  return null
}

function errorCode(error: unknown): string {
  const value = record(error)
  return typeof value?.code === 'string' ? value.code : 'cnb_operation_failed'
}

/** One login stream. Cancel is synchronous and also closes a handle that resolves later. */
export function subscribeRepositoryCnbLogin(
  target: RuntimeClientTarget,
  repo: Repo,
  handlers: { onEvent: (event: CnbLoginEvent) => void; onError: (code: string) => void }
): { cancel: () => void } {
  let active = true
  let subscription: { unsubscribe: () => void } | undefined
  const cancel = (): void => {
    if (!active) {
      return
    }
    active = false
    subscription?.unsubscribe()
  }
  void subscribeRuntimeRpc(
    target,
    'cnb.login',
    { project: cnbSourceProjectForRepo(target, repo) },
    {
      onEvent: (result) => {
        if (!active) {
          return
        }
        const event = loginEvent(result)
        if (!event) {
          cancel()
          handlers.onError('cnb_format_error')
          return
        }
        handlers.onEvent(event)
        if (event.kind === 'complete' || event.kind === 'failed') {
          cancel()
        }
      },
      onError: (error) => {
        if (active) {
          cancel()
          handlers.onError(errorCode(error))
        }
      },
      onClose: () => {
        if (active) {
          cancel()
          handlers.onError('cnb_transport_failed')
        }
      }
    }
  )
    .then((opened) => {
      if (active) {
        subscription = opened
      } else {
        opened.unsubscribe()
      }
    })
    .catch((error: unknown) => {
      if (active) {
        cancel()
        handlers.onError(errorCode(error))
      }
    })
  return { cancel }
}
