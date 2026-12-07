import { homedir, platform, userInfo } from 'node:os'
import { listWslDistrosAsync } from '../../wsl/discovery/distro-catalog'
import { runWslProcess } from '../../wsl/execution/wsl-runner'
import { CNB_CLI_VERSION } from '../../../shared/cnb/contracts/cnb-cli-contract'
import type {
  CnbAccountIdentity,
  CnbAccountLocation,
  CnbAccountScope,
  CnbScopeLoginEvent,
  CnbScopeStatus
} from '../../../shared/cnb/contracts/cnb-global-account'
import { cnbAccountEnvironmentId } from '../../../shared/cnb/contracts/cnb-global-account'
import { invalidateCnbScopeStatus, readCachedCnbScopeStatus } from './cnb-scope-status-read-cache'
import type { CnbErrorCode } from '../../../shared/cnb/identity/cnb-error-codes'
import { cnbErrorCodeForHttpStatus } from '../../../shared/cnb/identity/cnb-error-codes'
import { resolveCnbCliEligibility } from './cnb-cli-discovery'
import type { CnbCliFileIdentity } from './cnb-cli-eligibility'
import { runCnbCommand } from './cnb-command-runtime'
import { runCnbLogin } from './cnb-login-runtime'
import type { CnbWslExecutionLocation } from './cnb-wsl-discovery'
import { parseCnbAuthorizationUrl } from '../../../shared/cnb/identity/cnb-device-authorization'

const IDENTITY_TIMEOUT_MS = 10_000

type ScopeLocation = { kind: 'native' } | CnbWslExecutionLocation
type WslScopeExecution = {
  location: CnbWslExecutionLocation & { expectedUid: string }
  identity: CnbAccountIdentity
}
type ScopeExecution =
  | { location: { kind: 'native' }; identity: CnbAccountIdentity }
  | WslScopeExecution

/**
 * The owning runtime resolves its own locations. `native` is always this runtime's own OS user;
 * `wsl` must name one of this runtime's registered distributions. A paired client names its
 * server through the authenticated transport. Both native and WSL identities come from that server.
 */
export async function resolveScopeLocation(
  location: CnbAccountLocation,
  endpointIsEnvironment: boolean
): Promise<{ location: ScopeLocation } | { error: CnbErrorCode }> {
  if (endpointIsEnvironment !== Boolean(cnbAccountEnvironmentId(location))) {
    return { error: 'cnb_target_unavailable' }
  }
  if (location.kind === 'wsl' || location.kind === 'environment-wsl') {
    return (await listWslDistrosAsync()).includes(location.distro)
      ? { location: { kind: 'wsl', distro: location.distro } }
      : { error: 'cnb_target_unavailable' }
  }
  return { location: { kind: 'native' } }
}

function readNativeIdentity(): CnbAccountIdentity {
  const user = userInfo()
  return {
    uid: `native:${platform()}:${homedir()}`,
    username: user.username || 'unknown',
    platform: platform(),
    location: { kind: 'native' }
  }
}

const GUEST_IDENTITY_SCRIPT = [
  'set -eu',
  'PATH=/usr/bin:/bin; export PATH',
  'printf "%s\\n%s\\n" "$(id -u)" "$(id -un)"'
].join('\n')

export async function readWslIdentity(
  distro: string,
  signal?: AbortSignal
): Promise<WslScopeExecution | null> {
  const result = await runWslProcess({
    distro,
    loginPath: 'none',
    program: '/bin/sh',
    args: ['-c', GUEST_IDENTITY_SCRIPT, 'orca-cnb-identity'],
    env: { WSLENV: '' },
    timeoutMs: IDENTITY_TIMEOUT_MS,
    maxOutputBytes: 4096,
    signal
  })
  if (!result.environmentResolved || result.code !== 0 || result.outputTruncated) {
    return null
  }
  const [uid, username, extra] = result.stdout.trimEnd().split('\n')
  return /^\d+$/.test(uid) && username && !/[\r\n\0]/.test(username) && extra === undefined
    ? {
        location: { kind: 'wsl', distro, expectedUid: uid },
        identity: {
          uid: `wsl:${distro}:${uid}`,
          username,
          platform: 'linux',
          location: { kind: 'wsl', distro }
        }
      }
    : null
}

/** Resolve UID/username inside the same user context that will run the CLI and Git. */
async function readScopeExecution(
  location: ScopeLocation,
  signal?: AbortSignal
): Promise<ScopeExecution | null> {
  return location.kind === 'wsl'
    ? readWslIdentity(location.distro, signal)
    : { location, identity: readNativeIdentity() }
}

function statusForReadCode(code: CnbErrorCode): CnbScopeStatus['state'] {
  if (code === 'cnb_login_required' || code === 'cnb_authentication_failed') {
    return 'signed-out'
  }
  if (code === 'cnb_cli_missing' || code === 'cnb_cli_not_executable') {
    return 'cli-missing'
  }
  if (
    code === 'cnb_cli_incompatible' ||
    code === 'cnb_cli_unverified' ||
    code === 'cnb_cli_hash_mismatch'
  ) {
    return 'cli-incompatible'
  }
  if (
    code === 'cnb_cli_unreachable' ||
    code === 'cnb_target_unavailable' ||
    code === 'cnb_cli_runtime_too_old'
  ) {
    return 'cli-unavailable'
  }
  return 'query-failed'
}

function scopeStatusFailure(scope: CnbAccountScope, error: CnbErrorCode): CnbScopeStatus {
  return { scope, identity: null, state: statusForReadCode(error), error }
}

export async function scopeIdentityError(
  { location, identity }: ScopeExecution,
  signal?: AbortSignal
): Promise<CnbErrorCode | undefined> {
  // The guest checks its UID before reading credentials; confirm the scope still points there.
  if (location.kind === 'wsl' && !signal?.aborted) {
    const current = await readWslIdentity(location.distro, signal)
    if (!current) {
      return signal?.aborted ? 'cnb_cancelled' : 'cnb_target_unavailable'
    }
    if (current.identity.uid !== identity.uid || current.identity.username !== identity.username) {
      return 'cnb_scope_identity_changed'
    }
  }
  return signal?.aborted ? 'cnb_cancelled' : undefined
}

/** One scope status read: check the CLI and profile in the same account context. */
export async function readCnbScopeStatus(params: {
  scope: CnbAccountScope
  endpointIsEnvironment: boolean
  signal?: AbortSignal
  cacheConnectionId?: string
  force?: boolean
}): Promise<CnbScopeStatus> {
  const resolved = await resolveScopeLocation(params.scope.location, params.endpointIsEnvironment)
  if ('error' in resolved) {
    return { scope: params.scope, identity: null, state: 'unsupported', error: resolved.error }
  }
  const execution = await readScopeExecution(resolved.location, params.signal)
  if (!execution || params.signal?.aborted) {
    return scopeStatusFailure(
      params.scope,
      params.signal?.aborted ? 'cnb_cancelled' : 'cnb_target_unavailable'
    )
  }
  if (params.cacheConnectionId === undefined) {
    return (await probeScopeAccount(params.scope, execution, params.signal)).status
  }
  return readCachedCnbScopeStatus(
    params.scope,
    execution.identity,
    params.cacheConnectionId,
    params.force === true,
    async (signal) => (await probeScopeAccount(params.scope, execution, signal)).status
  )
}

async function probeScopeAccount(
  scope: CnbAccountScope,
  execution: ScopeExecution,
  signal?: AbortSignal,
  verifiedCli?: CnbCliFileIdentity
): Promise<{ status: CnbScopeStatus; cliIdentity?: CnbCliFileIdentity }> {
  const { location, identity } = execution
  const eligibility = verifiedCli
    ? { ok: true as const, identity: verifiedCli }
    : await resolveCnbCliEligibility(location)
  const cliIdentity = eligibility.ok ? eligibility.identity : undefined
  const read = eligibility.ok
    ? await runCnbCommand<{ userId: string; username: string }>({
        operation: 'read-user-profile',
        params: {},
        identity: eligibility.identity,
        location,
        signal
      })
    : eligibility
  if (!read.ok && read.code === 'cnb_scope_identity_changed') {
    return { status: scopeStatusFailure(scope, read.code) }
  }
  const identityError = await scopeIdentityError(execution, signal)
  if (identityError) {
    return { status: scopeStatusFailure(scope, identityError) }
  }
  return {
    cliIdentity,
    status: {
      scope,
      identity,
      ...(cliIdentity
        ? { version: CNB_CLI_VERSION, executablePath: cliIdentity.executablePath }
        : {}),
      ...(read.ok
        ? { state: 'signed-in', username: read.value.username }
        : { state: statusForReadCode(read.code), error: read.code })
    }
  }
}

const activeScopeLogins = new Map<string, AbortController>()

class CnbScopeLoginError extends Error {
  constructor(public readonly code: CnbErrorCode) {
    super(code)
  }
}

/** Cancellable device login for one explicit scope; the browser URL is verified before emission. */
export async function runCnbScopeLogin(params: {
  scope: CnbAccountScope
  endpointIsEnvironment: boolean
  emit: (event: CnbScopeLoginEvent) => void
  signal?: AbortSignal
}): Promise<void> {
  const emit = params.emit
  try {
    const resolved = await resolveScopeLocation(params.scope.location, params.endpointIsEnvironment)
    if ('error' in resolved) {
      throw new CnbScopeLoginError(resolved.error)
    }
    const execution = await readScopeExecution(resolved.location, params.signal)
    if (params.signal?.aborted) {
      throw new CnbScopeLoginError('cnb_cancelled')
    }
    if (!execution) {
      throw new CnbScopeLoginError('cnb_target_unavailable')
    }
    const key = execution.identity.uid
    if (activeScopeLogins.has(key)) {
      throw new CnbScopeLoginError('cnb_login_in_progress')
    }
    const stop = new AbortController()
    activeScopeLogins.set(key, stop)
    invalidateCnbScopeStatus(execution.identity)
    const abort = (): void => stop.abort()
    params.signal?.addEventListener('abort', abort, { once: true })
    try {
      if (params.signal?.aborted) {
        throw new CnbScopeLoginError('cnb_cancelled')
      }
      const { status, cliIdentity } = await probeScopeAccount(params.scope, execution, stop.signal)
      if (status.state === 'signed-in') {
        emit({ kind: 'complete', status })
        return
      }
      if (status.state !== 'signed-out' || !cliIdentity) {
        throw new CnbScopeLoginError(status.error ?? 'cnb_operation_failed')
      }
      const outcome = await runCnbLogin({
        identity: cliIdentity,
        signal: stop.signal,
        onAuthorizationUrl: (url) => {
          const verified = parseCnbAuthorizationUrl(url)
          if (verified && !stop.signal.aborted) {
            emit({ kind: 'authorization', url: verified })
          }
        }
      })
      if (!outcome.ok) {
        const identityError =
          outcome.code === 'cnb_cli_unverified'
            ? await scopeIdentityError(execution, stop.signal)
            : undefined
        throw new CnbScopeLoginError(identityError ?? outcome.code)
      }
      const { status: after } = await probeScopeAccount(
        params.scope,
        execution,
        stop.signal,
        cliIdentity
      )
      if (after.state !== 'signed-in') {
        throw new CnbScopeLoginError(after.error ?? 'cnb_authentication_failed')
      }
      emit({ kind: 'complete', status: after })
    } finally {
      invalidateCnbScopeStatus(execution.identity)
      params.signal?.removeEventListener('abort', abort)
      if (activeScopeLogins.get(key) === stop) {
        activeScopeLogins.delete(key)
      }
    }
  } catch (error) {
    const code =
      error instanceof CnbScopeLoginError
        ? error.code
        : params.signal?.aborted
          ? 'cnb_cancelled'
          : 'cnb_operation_failed'
    emit({ kind: 'failed', code })
  }
}

/** Shared mapping for read commands' verified-envelope failures. */
export function cnbReadErrorCode(status: number): CnbErrorCode {
  return status === 401 ? 'cnb_login_required' : cnbErrorCodeForHttpStatus(status)
}
