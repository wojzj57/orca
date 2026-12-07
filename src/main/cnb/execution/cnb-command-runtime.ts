import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { runCnbProcess } from './cnb-process'
import type { ProcessResult } from '@orca/process-host/process-spec'
import {
  DEFAULT_PROCESS_TIMEOUT_MS,
  DEFAULT_MAX_OUTPUT_BYTES
} from '@orca/process-host/process-spec'
import { reverifyCnbCliIdentity, sha256File, type CnbCliFileIdentity } from './cnb-cli-eligibility'
import { hardenWindowsCredentialPath } from '../../../shared/secure-storage/windows-credential-file-io'
import type { CnbRepository } from '../../../shared/cnb/identity/cnb-repository'
import { normalizeCnbRepository } from '../../../shared/cnb/identity/cnb-repository'
import {
  cnbErrorCodeForHttpStatus,
  cnbHttpStatusIsSuccess,
  type CnbErrorCode
} from '../../../shared/cnb/identity/cnb-error-codes'
import type { CnbCliLocation } from '../../../shared/cnb/contracts/cnb-cli-contract'
import { runWslCnbProcess, type CnbWslStageError } from './cnb-wsl-execution'
import { buildCnbChildEnv } from './cnb-native-child-env'
import { cnbSessionFailureCode, readCnbCliSessionToken } from './cnb-cli-session'

export { CNB_API_ENDPOINT } from './cnb-wsl-execution'
export { buildCnbChildEnv } from './cnb-native-child-env'

/** Fixed command registry; the module owns argv entirely. Callers pass a named operation only. */
export type CnbCommandName = 'read-user-profile' | 'read-repository-metadata'

type CnbCommandDefinition = {
  argv: (params: { repository?: CnbRepository }) => string[]
  requiredCapability: 'read-user-profile' | 'read-repository-metadata'
  parseData: (data: unknown, params: { repository?: CnbRepository }) => unknown
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** The JSON fields the two registered operations and the envelope decoder actually read. */
type CnbJsonFields = {
  id?: unknown
  username?: unknown
  path?: unknown
  status?: unknown
  data?: unknown
}

function isCnbJsonFields(value: unknown): value is CnbJsonFields {
  return value !== null && typeof value === 'object'
}

export const CNB_COMMAND_REGISTRY: Record<CnbCommandName, CnbCommandDefinition> = {
  'read-user-profile': {
    argv: () => ['users', 'get-user-info', '--verbose'],
    requiredCapability: 'read-user-profile',
    parseData: (data) => {
      if (!isCnbJsonFields(data)) {
        return null
      }
      const userId = asNonEmptyString(data.id)
      const username = asNonEmptyString(data.username)
      return userId && username ? { userId, username } : null
    }
  },
  'read-repository-metadata': {
    argv: ({ repository }) => [
      'repositories',
      'get-by-id',
      '--repo',
      repository?.path ?? '',
      '--verbose'
    ],
    requiredCapability: 'read-repository-metadata',
    parseData: (data, { repository }) => {
      if (!isCnbJsonFields(data) || !repository) {
        return null
      }
      const path = asNonEmptyString(data.path)
      const id = asNonEmptyString(data.id)
      if (!path || !id || path !== repository.path) {
        return null
      }
      return { repository, repositoryId: id }
    }
  }
}

export class CnbCommandError extends Error {
  constructor(
    public readonly code: CnbErrorCode,
    public readonly context?: {
      httpStatus?: number
      host?: string
      repository?: string
      capability?: string
      resultUnconfirmed?: boolean
      guestStopUnverified?: boolean
    }
  ) {
    super(code)
    this.name = 'CnbCommandError'
  }
}

export type CnbCommandRequest = {
  operation: CnbCommandName
  params: { repository?: CnbRepository }
  identity: CnbCliFileIdentity
  location?: CnbCliLocation
  signal?: AbortSignal
  platform?: NodeJS.Platform
  /** WSL guest termination cannot be verified; native cancellation is fully observed. */
  guestStopUnverified?: boolean
}

/** The launched path belongs to this call; a later replacement of the PATH candidate cannot run. */
export async function stageVerifiedNativeCnbExecutable(
  identity: CnbCliFileIdentity,
  privateDirectory: string
): Promise<string> {
  const stagedPath = join(privateDirectory, basename(identity.executablePath))
  await copyFile(identity.executablePath, stagedPath)
  if ((await sha256File(stagedPath)) !== identity.sha256) {
    throw new CnbCommandError('cnb_cli_unverified')
  }
  return stagedPath
}

export type CnbCommandOutcome<T> =
  | {
      ok: true
      value: T
    }
  | {
      ok: false
      code: CnbErrorCode
      httpStatus?: number
      resultUnconfirmed?: boolean
      guestStopUnverified?: boolean
    }

/** Decode one complete JSON envelope from stdout; `status` must be a number. */
export function decodeCnbEnvelope(
  stdout: string
): { status: number; data: unknown } | 'format_error' {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return 'format_error'
  }
  if (!isCnbJsonFields(parsed) || !('status' in parsed)) {
    return 'format_error'
  }
  const status = parsed.status
  // A verified HTTP status must be an integer in the standard 100-599 range; reject
  // fractional, zero, negative, or out-of-band values that could bypass error mapping.
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) {
    return 'format_error'
  }
  const data = 'data' in parsed ? parsed.data : null
  if (Array.isArray(data) && 'page' in parsed && 'pageSize' in parsed && 'total' in parsed) {
    return {
      status,
      data: { items: data, page: parsed.page, pageSize: parsed.pageSize, total: parsed.total }
    }
  }
  return { status, data }
}

/** Execute one named read operation with a verified executable and an isolated child env. */
export async function runCnbCommand<T = unknown>(
  request: CnbCommandRequest
): Promise<CnbCommandOutcome<T>> {
  const definition = CNB_COMMAND_REGISTRY[request.operation]
  const location = request.location ?? request.identity.location ?? { kind: 'native' as const }
  if (
    location.kind === 'ssh' ||
    (location.kind === 'wsl' &&
      (request.identity.location?.kind !== 'wsl' ||
        request.identity.location.distro !== location.distro)) ||
    (location.kind === 'native' && request.identity.location)
  ) {
    return { ok: false, code: 'cnb_cli_unverified' }
  }
  // Re-check file identity immediately before the CLI reads the user's login state.
  if (!(await reverifyCnbCliIdentity(request.identity))) {
    return { ok: false, code: 'cnb_cli_unverified' }
  }
  if (request.operation === 'read-repository-metadata') {
    const repository = normalizeCnbRepository(request.params.repository)
    if (!repository || !request.params.repository) {
      return { ok: false, code: 'cnb_invalid_repository' }
    }
  }

  const platform = request.platform ?? process.platform
  let homeDirectory: string | null = null
  try {
    const argv = definition.argv({ repository: request.params.repository })
    if (location.kind === 'wsl') {
      const guest = await runWslCnbProcess({
        identity: request.identity,
        argv,
        signal: request.signal
      })
      return decodeCnbProcessResult<T>(
        request,
        definition,
        guest.result,
        guest.guestStopUnverified,
        guest.stageError
      )
    }
    homeDirectory = await mkdtemp(join(tmpdir(), 'orca-cnb-home-'))
    if (platform === 'win32' && !(await hardenWindowsCredentialPath(homeDirectory, true))) {
      throw new CnbCommandError('cnb_cli_unverified')
    }
    const executablePath = await stageVerifiedNativeCnbExecutable(request.identity, homeDirectory)
    const cwd = homeDirectory
    const deadline = Date.now() + DEFAULT_PROCESS_TIMEOUT_MS
    const session = await readCnbCliSessionToken({
      executablePath,
      runDirectory: homeDirectory,
      homeDirectory: homedir(),
      platform,
      signal: request.signal,
      timeoutMs: DEFAULT_PROCESS_TIMEOUT_MS
    })
    if (session.status !== 'ready') {
      return { ok: false, code: cnbSessionFailureCode(session.status) }
    }
    const env = buildCnbChildEnv({
      homeDirectory: homedir(),
      runDirectory: homeDirectory,
      platform
    })
    env.CNB_TOKEN = session.token
    const spec = {
      program: executablePath,
      args: argv,
      cwd,
      env,
      timeoutMs: Math.max(1, deadline - Date.now()),
      maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
      killOnOutputLimit: true,
      signal: request.signal
    }
    const result: ProcessResult = await runCnbProcess(spec).catch(() => {
      throw new CnbCommandError('cnb_transport_failed', { resultUnconfirmed: true })
    })

    return decodeCnbProcessResult<T>(request, definition, result, false)
  } catch (error) {
    if (error instanceof CnbCommandError) {
      return {
        ok: false,
        code: error.code,
        resultUnconfirmed: error.context?.resultUnconfirmed,
        guestStopUnverified: error.context?.guestStopUnverified
      }
    }
    return { ok: false, code: 'cnb_transport_failed', resultUnconfirmed: true }
  } finally {
    if (homeDirectory) {
      // Child termination can briefly hold files; never surface cleanup as an unhandled rejection.
      void rm(homeDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(
        () => {}
      )
    }
  }
}

function decodeCnbProcessResult<T>(
  request: CnbCommandRequest,
  definition: CnbCommandDefinition,
  result: ProcessResult,
  guestStopUnverified: boolean,
  stageError?: CnbWslStageError
): CnbCommandOutcome<T> {
  if (request.signal?.aborted) {
    return guestStopUnverified
      ? { ok: false, code: 'cnb_cancelled', guestStopUnverified: true }
      : { ok: false, code: 'cnb_cancelled' }
  }
  if (result.timedOut) {
    return { ok: false, code: 'cnb_timeout', resultUnconfirmed: true, guestStopUnverified }
  }
  if (result.outputTruncated) {
    return { ok: false, code: 'cnb_output_limit', guestStopUnverified }
  }
  if (stageError === 'mismatch') {
    return { ok: false, code: 'cnb_cli_unverified' }
  }
  if (stageError === 'unavailable') {
    return { ok: false, code: 'cnb_cli_unreachable' }
  }
  if (stageError === 'identity-changed') {
    return { ok: false, code: 'cnb_scope_identity_changed' }
  }
  if (stageError === 'login-required') {
    return { ok: false, code: 'cnb_login_required' }
  }
  const envelope = decodeCnbEnvelope(result.stdout)
  if (envelope === 'format_error') {
    return { ok: false, code: 'cnb_format_error' }
  }
  if (!cnbHttpStatusIsSuccess(envelope.status)) {
    return {
      ok: false,
      code:
        envelope.status === 401 ? 'cnb_login_required' : cnbErrorCodeForHttpStatus(envelope.status),
      httpStatus: envelope.status
    }
  }
  if (result.code !== 0) {
    return { ok: false, code: 'cnb_operation_failed', httpStatus: envelope.status }
  }
  const value = definition.parseData(envelope.data, { repository: request.params.repository })
  if (!value) {
    return { ok: false, code: 'cnb_format_error' }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each registry parseData returns exactly the named operation's shape, which the caller declares via T.
  return { ok: true, value: value as T }
}
