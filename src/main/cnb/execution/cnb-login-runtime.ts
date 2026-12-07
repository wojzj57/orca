import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { runCnbProcess } from './cnb-process'
import { parseCnbAuthorizationUrl } from '../../../shared/cnb/identity/cnb-device-authorization'
import { CNB_HOST } from '../../../shared/cnb/identity/cnb-repository'
import { hardenWindowsCredentialPath } from '../../../shared/secure-storage/windows-credential-file-io'
import { reverifyCnbCliIdentity, type CnbCliFileIdentity } from './cnb-cli-eligibility'
import {
  CnbCommandError,
  stageVerifiedNativeCnbExecutable,
  type CnbCommandOutcome
} from './cnb-command-runtime'
import { buildCnbChildEnv } from './cnb-native-child-env'
import { runWslCnbLoginProcess } from './cnb-wsl-execution'

const LOGIN_OUTPUT_LIMIT = 64 * 1024
const LOGIN_TIMEOUT_MS = 600_000

function watchAuthorizationUrl(onUrl: (url: string) => void): (chunk: Buffer | string) => void {
  const decoder = new StringDecoder('utf8')
  let pending = ''
  let observedBytes = 0
  let found = false
  return (chunk) => {
    observedBytes += Buffer.byteLength(chunk)
    if (found || observedBytes > LOGIN_OUTPUT_LIMIT) {
      return
    }
    const lines = (pending + (typeof chunk === 'string' ? chunk : decoder.write(chunk))).split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      const url = parseCnbAuthorizationUrl(line.trim())
      if (url) {
        found = true
        onUrl(url)
        return
      }
    }
  }
}

async function runNativeCnbLogin(args: {
  identity: CnbCliFileIdentity
  signal?: AbortSignal
  onStdout: (chunk: Buffer | string) => void
}) {
  const directory = await mkdtemp(join(tmpdir(), 'orca-cnb-login-'))
  try {
    if (process.platform === 'win32' && !(await hardenWindowsCredentialPath(directory, true))) {
      throw new CnbCommandError('cnb_cli_unverified')
    }
    const executablePath = await stageVerifiedNativeCnbExecutable(args.identity, directory)
    const env = buildCnbChildEnv({
      homeDirectory: homedir(),
      runDirectory: directory,
      platform: process.platform
    })
    // The client opens the verified URL. Keep the CLI's browser launcher confined to staging.
    env.PATH = directory
    if (process.platform === 'win32') {
      env.ComSpec = join(directory, 'disabled-browser-shell.exe')
    }
    const result = await runCnbProcess({
      program: executablePath,
      args: ['login', '--host', CNB_HOST],
      cwd: directory,
      env,
      onStdout: args.onStdout,
      signal: args.signal,
      timeoutMs: LOGIN_TIMEOUT_MS,
      maxOutputBytes: LOGIN_OUTPUT_LIMIT,
      killOnOutputLimit: true
    })
    return { result, stageError: undefined, guestStopUnverified: false }
  } finally {
    void rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(
      () => {}
    )
  }
}

export async function runCnbLogin({
  identity,
  signal,
  onAuthorizationUrl
}: {
  identity: CnbCliFileIdentity
  signal?: AbortSignal
  onAuthorizationUrl: (url: string) => void
}): Promise<CnbCommandOutcome<void>> {
  try {
    if (signal?.aborted) {
      return { ok: false, code: 'cnb_cancelled' }
    }
    if (!(await reverifyCnbCliIdentity(identity))) {
      return { ok: false, code: 'cnb_cli_unverified' }
    }
    const args = { identity, signal, onStdout: watchAuthorizationUrl(onAuthorizationUrl) }
    const { result, stageError, guestStopUnverified } = await (identity.location
      ? runWslCnbLoginProcess(args)
      : runNativeCnbLogin(args))
    if (signal?.aborted) {
      return { ok: false, code: 'cnb_cancelled', guestStopUnverified }
    }
    if (result.timedOut) {
      return { ok: false, code: 'cnb_timeout', guestStopUnverified }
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
    if (stageError === 'login-in-progress') {
      return { ok: false, code: 'cnb_login_in_progress' }
    }
    return result.code === 0
      ? { ok: true, value: undefined }
      : { ok: false, code: 'cnb_operation_failed' }
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, code: 'cnb_cancelled' }
    }
    return {
      ok: false,
      code: error instanceof CnbCommandError ? error.code : 'cnb_transport_failed'
    }
  }
}
