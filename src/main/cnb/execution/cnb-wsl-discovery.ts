import { posix } from 'node:path'
import { runWslProcess } from '../../wsl/execution/wsl-runner'
import { CNB_CLI_VERSION } from '../../../shared/cnb/contracts/cnb-cli-contract'

const DISCOVERY_TIMEOUT_MS = 10_000
const DISCOVERY_OUTPUT_LIMIT = 64 * 1024

export const CNB_WSL_UID_MISMATCH = '__ORCA_CNB_UID_MISMATCH__'
export const CNB_WSL_UID_CHECK = [
  `if [ -n "$1" ] && [ "$(id -u)" != "$1" ]; then printf '%s\\n' '${CNB_WSL_UID_MISMATCH}' >&2; exit 125; fi`,
  'shift'
].join('\n')

export type CnbWslExecutionLocation = {
  kind: 'wsl'
  distro: string
  /** Resolved by the owning runtime for an account-scope operation. */
  expectedUid?: string
}

export type WslCnbDiscovery =
  | { status: 'ready'; arch: 'x64' | 'arm64'; paths: string[] }
  | { status: 'missing'; arch: 'x64' | 'arm64'; paths: [] }
  | { status: 'incompatible' | 'unreachable' | 'identity-changed' }

const DISCOVERY_SCRIPT = [
  'set -eu',
  '_orca_candidate_path=${PATH-}',
  'PATH=/usr/bin:/bin; export PATH',
  CNB_WSL_UID_CHECK,
  'case "$(uname -m)" in x86_64) _orca_arch=x64 ;; aarch64) _orca_arch=arm64 ;; *) exit 126 ;; esac',
  'command -v sha256sum >/dev/null 2>&1 || exit 127',
  'command -v stat >/dev/null 2>&1 || exit 127',
  'setsid --wait true >/dev/null 2>&1 || exit 127',
  'printf "__ORCA_CNB_ARCH__%s\\n" "$_orca_arch"',
  `_orca_install="$HOME/.orca/cnb/${CNB_CLI_VERSION}/cnb-linux-$_orca_arch"`,
  'if [ -f "$_orca_install" ] && [ -x "$_orca_install" ]; then printf "%s\\n" "$_orca_install"; fi',
  '_orca_win_mounts=$(awk \'$3 == "drvfs" || $3 == "9p" || $3 == "virtiofs" { print $2 }\' /proc/mounts 2>/dev/null || true)',
  '_orca_remaining=$_orca_candidate_path',
  'while :; do',
  '  case "$_orca_remaining" in *:*) _orca_dir=${_orca_remaining%%:*}; _orca_remaining=${_orca_remaining#*:}; _orca_more=1 ;; *) _orca_dir=$_orca_remaining; _orca_more= ;; esac',
  '  case "$_orca_dir" in /*) ;; *) _orca_dir= ;; esac',
  '  if [ -n "$_orca_dir" ]; then',
  '    _orca_candidate="${_orca_dir%/}/cnb"',
  '    _orca_skip=',
  '    case "$_orca_candidate" in */worktrees/*) _orca_skip=1 ;; esac',
  '    for _orca_mount in $_orca_win_mounts; do case "$_orca_candidate/" in "$_orca_mount"/*) _orca_skip=1 ;; esac; done',
  '    if [ -z "$_orca_skip" ] && [ -f "$_orca_candidate" ] && [ -x "$_orca_candidate" ]; then printf "%s\\n" "$_orca_candidate"; fi',
  '  fi',
  '  [ -n "$_orca_more" ] || break',
  'done'
].join('\n')

export async function discoverWslCnbCandidates(
  distro: string,
  expectedUid?: string
): Promise<WslCnbDiscovery> {
  try {
    const result = await runWslProcess({
      distro,
      loginPath: 'none',
      program: '/bin/sh',
      args: ['-c', DISCOVERY_SCRIPT, 'orca-cnb-discovery', expectedUid ?? ''],
      env: { WSLENV: '' },
      timeoutMs: DISCOVERY_TIMEOUT_MS,
      maxOutputBytes: DISCOVERY_OUTPUT_LIMIT
    })
    if (!result.environmentResolved || result.timedOut || result.outputTruncated) {
      return { status: 'unreachable' }
    }
    if (result.code === 125 && result.stderr.includes(CNB_WSL_UID_MISMATCH)) {
      return { status: 'identity-changed' }
    }
    if (result.code === 126) {
      return { status: 'incompatible' }
    }
    if (result.code !== 0) {
      return { status: 'unreachable' }
    }
    const [header, ...lines] = result.stdout.trimEnd().split('\n')
    const arch =
      header === '__ORCA_CNB_ARCH__x64'
        ? 'x64'
        : header === '__ORCA_CNB_ARCH__arm64'
          ? 'arm64'
          : null
    if (!arch) {
      return { status: 'unreachable' }
    }
    const paths = [
      ...new Set(lines.filter((path) => posix.isAbsolute(path) && !/[\r\n\0]/.test(path)))
    ]
    return paths.length ? { status: 'ready', arch, paths } : { status: 'missing', arch, paths: [] }
  } catch {
    return { status: 'unreachable' }
  }
}

/** Read the guest file identity without ever passing a project token to this process. */
export async function readWslCnbFileIdentity(
  distro: string,
  executablePath: string,
  expectedUid?: string
): Promise<{ sha256: string; signature: string } | null> {
  if (!posix.isAbsolute(executablePath) || /[\r\n\0]/.test(executablePath)) {
    return null
  }
  try {
    const result = await runWslProcess({
      distro,
      loginPath: 'none',
      program: '/bin/sh',
      args: [
        '-c',
        [
          'set -eu',
          'PATH=/usr/bin:/bin; export PATH',
          CNB_WSL_UID_CHECK,
          '[ -f "$1" ] && [ -x "$1" ] || exit 1',
          'sha256sum -- "$1" | cut -c1-64',
          'stat -Lc \'%d:%i:%s:%Y:%Z\' -- "$1"'
        ].join('\n'),
        'orca-cnb-identity',
        expectedUid ?? '',
        executablePath
      ],
      env: { WSLENV: '' },
      timeoutMs: DISCOVERY_TIMEOUT_MS,
      maxOutputBytes: 1024
    })
    if (result.code !== 0 || result.timedOut || result.outputTruncated) {
      return null
    }
    const [sha256, signature, extra] = result.stdout.trim().split('\n')
    return /^[0-9a-f]{64}$/.test(sha256) && /^\d+:\d+:\d+:\d+:\d+$/.test(signature) && !extra
      ? { sha256, signature }
      : null
  } catch {
    return null
  }
}
