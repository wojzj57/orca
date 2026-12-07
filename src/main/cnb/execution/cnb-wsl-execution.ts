import { runCnbProcess } from './cnb-process'
import type { ProcessResult, ProcessTerminationBarrier } from '@orca/process-host/process-spec'
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_PROCESS_TIMEOUT_MS
} from '@orca/process-host/process-spec'
import { createWslProcessGroupTermination } from '../../git/command-runner/process-capture/wsl-process-group-termination'
import { resolveWslExecutablePathAsync } from '../../wsl/execution/wsl-executable-path'
import { resolveWslInteropSpawnCwdAsync } from '../../wsl/execution/wsl-interop-spawn-directory'
import { buildWslExecArgs } from '../../../shared/shell/wsl/wsl-login-shell-command'
import type { CnbCliFileIdentity } from './cnb-cli-eligibility'
import { CNB_WSL_UID_CHECK, CNB_WSL_UID_MISMATCH } from './cnb-wsl-discovery'

export const CNB_API_ENDPOINT = 'https://api.cnb.cool' as const
const STAGE_MISMATCH_MARKER = '__ORCA_CNB_STAGE_HASH_MISMATCH__'
const STAGE_UNAVAILABLE_MARKER = '__ORCA_CNB_STAGE_UNAVAILABLE__'
const LOGIN_REQUIRED_MARKER = '__ORCA_CNB_LOGIN_REQUIRED__'
const LOGIN_IN_PROGRESS_MARKER = '__ORCA_CNB_LOGIN_IN_PROGRESS__'
const LOGIN_PROCESS_TIMEOUT_MS = 10 * 60 * 1000
const LOGIN_MAX_OUTPUT_BYTES = 64 * 1024

const GUEST_BOOTSTRAP_SCRIPT = [
  'set -eu',
  'PATH=/usr/bin:/bin',
  'export PATH HOME',
  CNB_WSL_UID_CHECK,
  'case "${HOME:-}" in /*) [ -d "$HOME" ] || exit 125 ;; *) exit 125 ;; esac',
  'unset LD_PRELOAD LD_LIBRARY_PATH LD_AUDIT LD_DEBUG BASH_ENV ENV CDPATH GCONV_PATH PYTHONPATH NODE_OPTIONS',
  'unset CNB_TOKEN',
  'cd /tmp || exit 125',
  "_orca_names=$(env | sed -n 's/=.*//p')",
  'for _orca_name in $_orca_names; do',
  '  case "$_orca_name" in CNB_API_ENDPOINT|PATH|HOME) ;; *) unset "$_orca_name" 2>/dev/null || true ;; esac',
  'done',
  'exec "$@"'
].join('\n')

/** Only the fixed endpoint crosses the Windows-to-guest boundary. */
export function buildCnbWslHostEnv(): NodeJS.ProcessEnv {
  const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows'
  return {
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    PATH: `${systemRoot}\\System32;${systemRoot}`,
    WSL_UTF8: '1',
    WSLENV: 'CNB_API_ENDPOINT/u',
    CNB_API_ENDPOINT
  }
}

const GUEST_STAGE_SCRIPT = [
  'set -eu',
  '_orca_pgid=$(ps -o pgid= -p "$$" 2>/dev/null) || exit 125',
  '_orca_pgid=$(printf "%s" "$_orca_pgid" | tr -d " ")',
  `[ "$_orca_pgid" = "$$" ] || { printf '%s\\n' '${STAGE_UNAVAILABLE_MARKER}' >&2; exit 125; }`,
  '_orca_source=$1',
  '_orca_expected=$2',
  'shift 2',
  `setsid --wait true >/dev/null 2>&1 || { printf '%s\\n' '${STAGE_UNAVAILABLE_MARKER}' >&2; exit 125; }`,
  `_orca_dir=$(mktemp -d /tmp/orca-cnb-run-XXXXXXXX) || { printf '%s\\n' '${STAGE_UNAVAILABLE_MARKER}' >&2; exit 125; }`,
  'trap \'rm -rf -- "$_orca_dir"\' 0',
  "trap 'exit 143' TERM HUP INT",
  'cp -- "$_orca_source" "$_orca_dir/cnb" || exit 125',
  'chmod 0700 "$_orca_dir/cnb" || exit 125',
  '_orca_hash=$(sha256sum -- "$_orca_dir/cnb" | cut -c1-64)',
  `if [ "$_orca_hash" != "$_orca_expected" ]; then printf '%s\\n' '${STAGE_MISMATCH_MARKER}' >&2; exit 126; fi`
]

const GUEST_COMMAND_SCRIPT = [
  ...GUEST_STAGE_SCRIPT,
  'PATH=/usr/bin:/bin',
  'export PATH HOME CNB_API_ENDPOINT',
  `[ -x /usr/bin/git ] || [ -x /bin/git ] || { printf '%s\\n' '${STAGE_UNAVAILABLE_MARKER}' >&2; exit 125; }`,
  'mkdir -m 0700 "$_orca_dir/.git" "$_orca_dir/.git/objects" "$_orca_dir/.git/refs" || exit 125',
  'printf \'ref: refs/heads/orca-cnb\\n\' > "$_orca_dir/.git/HEAD"',
  'printf \'[core]\\n\\trepositoryformatversion = 0\\n\\tbare = false\\n[remote "origin"]\\n\\turl = https://cnb.cool/orca/session.git\\n\' > "$_orca_dir/.git/config"',
  'cd "$_orca_dir" || exit 125',
  `_orca_login_required() { printf '%s\\n' '${LOGIN_REQUIRED_MARKER}' >&2; exit 127; }`,
  '_orca_credential=$(printf \'protocol=https\\nhost=cnb.cool\\npath=orca/session.git\\n\\n\' | GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 "$_orca_dir/cnb" git-credential get 2>/dev/null) || _orca_login_required',
  '_orca_token=',
  '_orca_found=0',
  'while IFS= read -r _orca_line; do',
  '  case "$_orca_line" in',
  '    password=*) [ "$_orca_found" -eq 0 ] || _orca_login_required; _orca_found=1; _orca_token=${_orca_line#password=} ;;',
  '  esac',
  'done <<_ORCA_CREDENTIAL',
  '$_orca_credential',
  '_ORCA_CREDENTIAL',
  '[ "$_orca_found" -eq 1 ] && [ -n "$_orca_token" ] && [ "${#_orca_credential}" -le 16384 ] || _orca_login_required',
  'unset _orca_credential _orca_line _orca_found',
  'CNB_TOKEN=$_orca_token "$_orca_dir/cnb" "$@"'
].join('\n')

const GUEST_LOGIN_SCRIPT = [
  ...GUEST_STAGE_SCRIPT,
  'cd "$_orca_dir" || exit 125',
  'umask 077',
  `_orca_lock_unavailable() { printf '%s\\n' '${STAGE_UNAVAILABLE_MARKER}' >&2; exit 125; }`,
  'command -v flock >/dev/null 2>&1 || _orca_lock_unavailable',
  '_orca_home=$(realpath -- "$HOME") || _orca_lock_unavailable',
  '_orca_lock=$(realpath -m -- "$_orca_home/.orca/cnb/login.lock") || _orca_lock_unavailable',
  'case "$_orca_lock" in "$_orca_home"/*) ;; *) _orca_lock_unavailable ;; esac',
  'mkdir -p -- "${_orca_lock%/*}" || _orca_lock_unavailable',
  // --no-fork keeps the lock in the CLI even when the Windows launcher closes first.
  '_orca_exit=0',
  'flock --no-fork -n -E 200 "$_orca_lock" env "PATH=$_orca_dir" "$_orca_dir/cnb" login --host cnb.cool || _orca_exit=$?',
  'case "$_orca_exit" in',
  `  200) printf '%s\\n' '${LOGIN_IN_PROGRESS_MARKER}' >&2; exit 200 ;;`,
  '  6[4-9]|7[0-8]) _orca_lock_unavailable ;;',
  '  *) exit "$_orca_exit" ;;',
  'esac'
].join('\n')

const STAGE_ERRORS = [
  [CNB_WSL_UID_MISMATCH, 'identity-changed'],
  [STAGE_MISMATCH_MARKER, 'mismatch'],
  [STAGE_UNAVAILABLE_MARKER, 'unavailable'],
  [LOGIN_REQUIRED_MARKER, 'login-required'],
  [LOGIN_IN_PROGRESS_MARKER, 'login-in-progress']
] as const

export type CnbWslStageError = (typeof STAGE_ERRORS)[number][1]

export type WslCnbProcessResult = {
  result: ProcessResult
  guestStopUnverified: boolean
  stageError?: CnbWslStageError
}

export async function runWslCnbProcess(args: {
  identity: CnbCliFileIdentity
  argv: readonly string[]
  signal?: AbortSignal
}): Promise<WslCnbProcessResult> {
  return runWslCnbGuestProcess({
    identity: args.identity,
    argv: args.argv,
    script: GUEST_COMMAND_SCRIPT,
    timeoutMs: DEFAULT_PROCESS_TIMEOUT_MS,
    maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
    signal: args.signal
  })
}

/** Device login writes to the guest user's existing CNB CLI session. */
export async function runWslCnbLoginProcess(args: {
  identity: CnbCliFileIdentity
  signal?: AbortSignal
  onStdout?: (chunk: Buffer | string) => void
}): Promise<WslCnbProcessResult> {
  return runWslCnbGuestProcess({
    identity: args.identity,
    argv: [],
    script: GUEST_LOGIN_SCRIPT,
    timeoutMs: LOGIN_PROCESS_TIMEOUT_MS,
    maxOutputBytes: LOGIN_MAX_OUTPUT_BYTES,
    signal: args.signal,
    onStdout: args.onStdout
  })
}

async function runWslCnbGuestProcess(args: {
  identity: CnbCliFileIdentity
  argv: readonly string[]
  script: string
  timeoutMs: number
  maxOutputBytes: number
  signal?: AbortSignal
  onStdout?: (chunk: Buffer | string) => void
}): Promise<WslCnbProcessResult> {
  const location = args.identity.location
  if (!location) {
    throw new Error('WSL CNB execution requires a verified guest identity')
  }
  const termination = createWslProcessGroupTermination(location.distro, location.expectedUid)
  let stopVerified = false
  const barrier: ProcessTerminationBarrier = {
    observeStderr: termination.observeStderr,
    signal: async (child, signal) => {
      stopVerified = (await termination.signal(child, signal)) || stopVerified
      return stopVerified
    },
    force: async (child) => {
      stopVerified = (await termination.force(child)) || stopVerified
      return stopVerified
    }
  }
  const groupArgs = termination.wrapGuestArgs([
    '/bin/sh',
    '-c',
    args.script,
    'orca-cnb',
    args.identity.executablePath,
    args.identity.sha256,
    ...args.argv
  ])
  const guestArgs = [
    '/bin/sh',
    '-c',
    GUEST_BOOTSTRAP_SCRIPT,
    'orca-cnb-bootstrap',
    location.expectedUid ?? '',
    ...groupArgs
  ]
  const result = await runCnbProcess({
    program: await resolveWslExecutablePathAsync(),
    args: buildWslExecArgs(location.distro, guestArgs),
    cwd: await resolveWslInteropSpawnCwdAsync(),
    env: buildCnbWslHostEnv(),
    timeoutMs: args.timeoutMs,
    maxOutputBytes: args.maxOutputBytes,
    killOnOutputLimit: true,
    signal: args.signal,
    onStdout: args.onStdout,
    terminationBarrier: barrier
  })
  const stderr = termination.stripControlOutput(result.stderr)
  return {
    result: { ...result, stderr },
    guestStopUnverified: Boolean(
      (args.signal?.aborted || result.timedOut || result.outputTruncated) && !stopVerified
    ),
    stageError: STAGE_ERRORS.find(([marker]) => stderr.includes(marker))?.[1]
  }
}
