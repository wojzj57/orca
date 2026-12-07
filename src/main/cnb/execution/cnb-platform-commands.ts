import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCnbProcess } from './cnb-process'
import type { ProcessResult } from '@orca/process-host/process-spec'
import {
  DEFAULT_PROCESS_TIMEOUT_MS,
  DEFAULT_MAX_OUTPUT_BYTES
} from '@orca/process-host/process-spec'
import { reverifyCnbCliIdentity } from './cnb-cli-eligibility'
import { hardenWindowsCredentialPath } from '../../../shared/secure-storage/windows-credential-file-io'
import { normalizeCnbRepository } from '../../../shared/cnb/identity/cnb-repository'
import { isCanonicalCnbPullRequestNumber } from '../../../shared/cnb/identity/cnb-pull-request'
import {
  cnbErrorCodeForHttpStatus,
  cnbHttpStatusIsSuccess
} from '../../../shared/cnb/identity/cnb-error-codes'
import type { CnbCliLocation } from '../../../shared/cnb/contracts/cnb-cli-contract'
import { resolveCnbCliEligibility } from './cnb-cli-discovery'
import { readWslIdentity, scopeIdentityError } from './cnb-scope-runtime'
import { stageVerifiedNativeCnbExecutable, decodeCnbEnvelope } from './cnb-command-runtime'
import { runWslCnbProcess, type CnbWslStageError } from './cnb-wsl-execution'
import { buildCnbChildEnv } from './cnb-native-child-env'
import { cnbSessionFailureCode, readCnbCliSessionToken } from './cnb-cli-session'
import { argvForCnbPlatformRead } from './cnb-platform-read-argv'
import { readCnbPlatformQuery, type CnbPlatformReadOutcome } from './cnb-platform-pagination'
import type {
  CnbPlatformReadName,
  CnbPlatformReadParams,
  CnbPlatformReadResult
} from './cnb-platform-read-data'

export type { CnbPlatformReadOutcome } from './cnb-platform-pagination'
export {
  decodeCnbPlatformData,
  type CnbPlatformReadName,
  type CnbPlatformReadParams,
  type CnbPlatformReadResult
} from './cnb-platform-read-data'

function decodeProcessResult(
  result: ProcessResult,
  signal: AbortSignal | undefined,
  stageError?: CnbWslStageError
): CnbPlatformReadOutcome<unknown> {
  if (signal?.aborted) {
    return { ok: false, code: 'cnb_cancelled' }
  }
  if (result.timedOut) {
    return { ok: false, code: 'cnb_timeout' }
  }
  if (result.outputTruncated) {
    return { ok: false, code: 'cnb_output_limit' }
  }
  switch (stageError) {
    case 'mismatch':
      return { ok: false, code: 'cnb_cli_unverified' }
    case 'identity-changed':
      return { ok: false, code: 'cnb_scope_identity_changed' }
    case 'unavailable':
      return { ok: false, code: 'cnb_cli_unreachable' }
    case 'login-required':
      return { ok: false, code: 'cnb_login_required' }
    case 'login-in-progress':
      return { ok: false, code: 'cnb_login_in_progress' }
    case undefined:
      break
  }
  const envelope = decodeCnbEnvelope(result.stdout)
  if (envelope === 'format_error') {
    return { ok: false, code: 'cnb_format_error' }
  }
  if (!cnbHttpStatusIsSuccess(envelope.status)) {
    return {
      ok: false,
      code:
        envelope.status === 401 ? 'cnb_login_required' : cnbErrorCodeForHttpStatus(envelope.status)
    }
  }
  if (result.code !== 0) {
    return { ok: false, code: 'cnb_operation_failed' }
  }
  return { ok: true, value: envelope.data }
}

/**
 * Execute one named platform read. The endpoint resolves its own CLI location through
 * `resolveScopeLocation` before calling; this module keeps argv fixed and re-verifies the CLI.
 */
export async function runCnbPlatformRead<T extends CnbPlatformReadName>(request: {
  operation: T
  params: CnbPlatformReadParams<T>
  location: CnbCliLocation
  signal?: AbortSignal
}): Promise<CnbPlatformReadOutcome<CnbPlatformReadResult[T]>> {
  const params = request.params
  const location = request.location
  if (!normalizeCnbRepository(params.repository)) {
    return { ok: false, code: 'cnb_invalid_repository' }
  }
  if (location.kind === 'ssh') {
    return { ok: false, code: 'cnb_target_unavailable' }
  }
  if ('number' in params && !isCanonicalCnbPullRequestNumber(params.number)) {
    return { ok: false, code: 'cnb_invalid_arguments' }
  }
  if ('person' in params && !/^[\p{L}\p{N}_.-]{1,128}$/u.test(params.person)) {
    return { ok: false, code: 'cnb_invalid_arguments' }
  }
  let homeDirectory: string | null = null
  try {
    const execution =
      location.kind === 'wsl' ? await readWslIdentity(location.distro, request.signal) : null
    if (request.signal?.aborted) {
      return { ok: false, code: 'cnb_cancelled' }
    }
    if (location.kind === 'wsl' && !execution) {
      return { ok: false, code: 'cnb_target_unavailable' }
    }
    const eligibility = await resolveCnbCliEligibility(execution?.location ?? location)
    if (!eligibility.ok) {
      const changed =
        execution && eligibility.code !== 'cnb_scope_identity_changed'
          ? await scopeIdentityError(execution, request.signal)
          : undefined
      return { ok: false, code: changed ?? eligibility.code }
    }
    const identity = eligibility.identity
    const locationMatches = execution
      ? identity.location?.distro === execution.location.distro &&
        identity.location.expectedUid === execution.location.expectedUid
      : !identity.location
    if (!locationMatches || !(await reverifyCnbCliIdentity(identity))) {
      const changed = execution ? await scopeIdentityError(execution, request.signal) : undefined
      return { ok: false, code: changed ?? 'cnb_cli_unverified' }
    }
    if (execution) {
      const timeout = AbortSignal.timeout(DEFAULT_PROCESS_TIMEOUT_MS)
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout
      const outcome = await readCnbPlatformQuery<T>(params, async (query) => {
        const argv = argvForCnbPlatformRead(query)
        const guest = await runWslCnbProcess({ identity, argv, signal })
        return timeout.aborted && !request.signal?.aborted
          ? { ok: false, code: 'cnb_timeout' }
          : decodeProcessResult(guest.result, request.signal, guest.stageError)
      })
      if (!outcome.ok) {
        return outcome
      }
      const changed = await scopeIdentityError(execution, signal)
      if (timeout.aborted && !request.signal?.aborted) {
        return { ok: false, code: 'cnb_timeout' }
      }
      return changed ? { ok: false, code: changed } : outcome
    }
    homeDirectory = await mkdtemp(join(tmpdir(), 'orca-cnb-read-'))
    if (process.platform === 'win32' && !(await hardenWindowsCredentialPath(homeDirectory, true))) {
      return { ok: false, code: 'cnb_cli_unverified' }
    }
    const executablePath = await stageVerifiedNativeCnbExecutable(identity, homeDirectory)
    const deadline = Date.now() + DEFAULT_PROCESS_TIMEOUT_MS
    const session = await readCnbCliSessionToken({
      executablePath,
      runDirectory: homeDirectory,
      homeDirectory: homedir(),
      platform: process.platform,
      signal: request.signal,
      timeoutMs: DEFAULT_PROCESS_TIMEOUT_MS
    })
    if (session.status !== 'ready') {
      return { ok: false, code: cnbSessionFailureCode(session.status) }
    }
    const env = buildCnbChildEnv({
      homeDirectory: homedir(),
      runDirectory: homeDirectory,
      platform: process.platform
    })
    env.CNB_TOKEN = session.token
    const cwd = homeDirectory
    return await readCnbPlatformQuery<T>(params, async (query) => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        return { ok: false, code: 'cnb_timeout' }
      }
      const result = await runCnbProcess({
        program: executablePath,
        args: argvForCnbPlatformRead(query),
        cwd,
        env,
        timeoutMs: remaining,
        maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
        killOnOutputLimit: true,
        signal: request.signal
      })
      return decodeProcessResult(result, request.signal)
    })
  } catch {
    return { ok: false, code: request.signal?.aborted ? 'cnb_cancelled' : 'cnb_transport_failed' }
  } finally {
    if (homeDirectory) {
      void rm(homeDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(
        () => {}
      )
    }
  }
}
