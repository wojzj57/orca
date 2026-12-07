import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { subscribeRuntimeRpc } from '@/runtime/rpc/subscriptions/runtime-rpc-subscribe'
import { parseCnbAuthorizationUrl } from '../../../../shared/cnb/identity/cnb-device-authorization'
import { CNB_ERROR_CODES } from '../../../../shared/cnb/identity/cnb-error-codes'
import type { CnbErrorCode } from '../../../../shared/cnb/identity/cnb-error-codes'
import { hasRuntimeRpcErrorCode } from '../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import {
  isRecoverableRemoteRuntimeConnectionError,
  toRemoteRuntimeClientErrorLike
} from '../../../../shared/remote-runtime/remote-runtime-client-error-classification'
import {
  cnbAccountScopeForTarget,
  type CnbAccountIdentity,
  type CnbAccountLocation,
  type CnbAccountScope,
  type CnbScopeLoginEvent,
  type CnbScopeStatus
} from '../../../../shared/cnb/contracts/cnb-global-account'
import { normalizeCnbCliLocation } from '../../../../shared/cnb/contracts/cnb-cli-contract'
import { CnbScopeStatusCache } from '../../../../shared/cnb/contracts/cnb-scope-status-cache'

const STATUS_TIMEOUT_MS = 30_000
// A desktop renderer stays with the same native runtime and OS user for its lifetime.
const nativeStatusCache = new CnbScopeStatusCache()
const nativeStatusKey = 'native'
const SCOPE_STATES: readonly CnbScopeStatus['state'][] = [
  'checking',
  'signed-in',
  'signed-out',
  'cli-missing',
  'cli-unavailable',
  'cli-incompatible',
  'query-failed',
  'unsupported'
]
const NODE_PLATFORMS: readonly NodeJS.Platform[] = [
  'aix',
  'android',
  'cygwin',
  'darwin',
  'freebsd',
  'haiku',
  'linux',
  'netbsd',
  'openbsd',
  'sunos',
  'win32'
]

export function cnbAccountScope(
  target: RuntimeClientTarget,
  location: CnbAccountLocation
): CnbAccountScope | null {
  return cnbAccountScopeForTarget(target, location)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function accountIdentity(value: unknown): CnbAccountIdentity | null {
  if (!isRecord(value)) {
    return null
  }
  const { uid, username } = value
  const platform = NODE_PLATFORMS.find((candidate) => candidate === value.platform)
  const location = normalizeCnbCliLocation(value.location)
  return typeof uid === 'string' &&
    uid &&
    typeof username === 'string' &&
    username &&
    platform &&
    location &&
    location.kind !== 'ssh'
    ? { uid, username, platform, location }
    : null
}

function status(value: unknown, scope: CnbAccountScope): CnbScopeStatus | null {
  if (!isRecord(value)) {
    return null
  }
  const state = SCOPE_STATES.find((candidate) => candidate === value.state)
  const identity = accountIdentity(value.identity)
  if (!state || (!identity && (value.identity !== null || state === 'signed-in'))) {
    return null
  }
  const error = CNB_ERROR_CODES.find((code) => code === value.error)
  return {
    scope,
    identity,
    state,
    ...(typeof value.username === 'string' ? { username: value.username } : {}),
    ...(typeof value.version === 'string' ? { version: value.version } : {}),
    ...(error ? { error } : {})
  }
}

export function peekCnbScopeStatus(scope: CnbAccountScope): CnbScopeStatus | undefined {
  return scope.location.kind === 'native' ? nativeStatusCache.peek(nativeStatusKey) : undefined
}

export async function getCnbScopeStatus(
  scope: CnbAccountScope,
  signal?: AbortSignal,
  force = false
): Promise<CnbScopeStatus> {
  signal?.throwIfAborted()
  const next =
    scope.location.kind === 'native'
      ? await nativeStatusCache.read(nativeStatusKey, force, () =>
          requestCnbScopeStatus(scope, undefined, force)
        )
      : await requestCnbScopeStatus(scope, signal, force)
  signal?.throwIfAborted()
  return next
}

async function requestCnbScopeStatus(
  scope: CnbAccountScope,
  signal?: AbortSignal,
  force?: boolean
): Promise<CnbScopeStatus> {
  const params = { location: scope.location, ...(force ? { force: true } : {}) }
  const value = await callRuntimeRpc<unknown>(scope.target, 'cnb.getScopeStatus', params, {
    timeoutMs: STATUS_TIMEOUT_MS,
    signal
  })
  const parsed = status(value, scope)
  if (!parsed) {
    throw Object.assign(new Error('cnb_format_error'), { code: 'cnb_format_error' })
  }
  return parsed
}

function loginEvent(value: unknown, scope: CnbAccountScope): CnbScopeLoginEvent | null {
  if (!isRecord(value)) {
    return null
  }
  const event = value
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
    const completed = status(event.status, scope)
    return completed ? { kind: 'complete', status: completed } : null
  }
  return null
}

/** One scope login stream. Cancel closes the handle even if it resolves after cancellation. */
export function subscribeCnbScopeLogin(
  scope: CnbAccountScope,
  handlers: { onEvent: (event: CnbScopeLoginEvent) => void; onError: (code: CnbErrorCode) => void }
): { cancel: () => void } {
  if (scope.location.kind === 'native') {
    nativeStatusCache.invalidate(nativeStatusKey)
  }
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
    scope.target,
    'cnb.loginScope',
    { location: scope.location },
    {
      onEvent: (result) => {
        if (!active) {
          return
        }
        const event = loginEvent(result, scope)
        if (!event) {
          cancel()
          handlers.onError('cnb_format_error')
          return
        }
        if (event.kind === 'complete' && scope.location.kind === 'native') {
          nativeStatusCache.remember(nativeStatusKey, event.status)
        }
        handlers.onEvent(event)
        if (event.kind === 'complete' || event.kind === 'failed') {
          cancel()
        }
      },
      onError: (error) => {
        if (active) {
          cancel()
          handlers.onError(cnbScopeRpcErrorCode(scope, error))
        }
      },
      onClose: () => {
        if (active) {
          cancel()
          handlers.onError(
            scope.target.kind === 'environment' ? 'cnb_target_unavailable' : 'cnb_transport_failed'
          )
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
        handlers.onError(cnbScopeRpcErrorCode(scope, error))
      }
    })
  return { cancel }
}

export function cnbScopeRpcErrorCode(scope: CnbAccountScope, error: unknown): CnbErrorCode {
  const cnbCode = CNB_ERROR_CODES.find((code) => hasRuntimeRpcErrorCode(error, code))
  if (cnbCode) {
    return cnbCode
  }
  if (scope.target.kind === 'environment') {
    if (
      hasRuntimeRpcErrorCode(error, 'runtime_manually_disconnected') ||
      isRecoverableRemoteRuntimeConnectionError(toRemoteRuntimeClientErrorLike(error))
    ) {
      return 'cnb_target_unavailable'
    }
    if (
      hasRuntimeRpcErrorCode(error, 'method_not_found') ||
      hasRuntimeRpcErrorCode(error, 'unsupported_method') ||
      (scope.location.kind === 'environment-wsl' &&
        hasRuntimeRpcErrorCode(error, 'invalid_argument'))
    ) {
      return 'cnb_cli_runtime_too_old'
    }
  }
  return 'cnb_operation_failed'
}
