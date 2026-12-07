import { posix, win32 } from 'node:path'
import { quotePosixShell, quoteCmdDoubleQuoted } from '../../shell/launch/shell-argument-quoting'
import { quotePowerShellLiteral } from '../../shell/launch/powershell-native-argument'

/** Domain-limited credential config; every key and the site are fixed here, never caller-supplied. */
export const CNB_CREDENTIAL_HELPER_KEY = 'credential.https://cnb.cool.helper' as const
export const CNB_CREDENTIAL_USE_HTTP_PATH_KEY = 'credential.https://cnb.cool.useHttpPath' as const
export const CNB_CREDENTIAL_HOST = 'https://cnb.cool' as const
// Git appends the operation (get/store/erase); the CLI subcommand names the helper only.
// The leading `!` marks the value as a shell command so a quoted path with arguments is
// executed rather than resolved as `git credential-<name>`. Verified against Git 2.51/2.53.
const CNB_CREDENTIAL_SUBCOMMAND = 'git-credential' as const
const CNB_CREDENTIAL_HELPER_PREFIX = '!' as const
export const CNB_GIT_CONFIG_PARAMETERS_KEY = 'GIT_CONFIG_PARAMETERS' as const

/**
 * Higher-priority CNB CLI token overrides. The helper unsets these in its OWN shell so the
 * saved login (not an external env token) is authoritative, without altering the parent
 * Git/terminal env. Keep HOME and the pinned CNB_API_ENDPOINT.
 */
const CNB_CHILD_TOKEN_ENV_KEYS = [
  'CNB_TOKEN',
  'CNB_ACCESS_TOKEN',
  'CNB_AUTH_TOKEN',
  'CNB_API_TOKEN',
  'CNB_TOKEN_FILE',
  'CNB_SITE_OVERRIDE',
  'CNB_TOKEN_FOR_CODEBUDDY',
  'AGENTOS_RUNTIME_ID',
  'WORKBUDDY_TOKEN_URL_CNB_APP'
] as const

/**
 * Git's config-from-parameter syntax: each COMPLETE `key=value` is ONE single-quoted parameter
 * (`'key=value'`), spaces separate entries, and a single quote closes/escapes/reopens as `'\''`.
 * Whole-pair quoting is the Git 2.25 baseline form: `sq_dequote_to_argv` in 2.25 treats an `=`
 * following a closing quote as a bogus format, so `'key'='value'` only parses on newer Git.
 * Backslashes and double quotes pass through verbatim. Existing parameters are kept byte-for-byte
 * and new entries appended. Verified against real `git credential fill` on Windows/Ubuntu.
 */
export function encodeGitConfigParameters(
  existing: string | undefined,
  entries: { key: string; value: string }[]
): string {
  const encoded = entries.map(({ key, value }) => `'${quoteParameter(`${key}=${value}`)}'`)
  if (!existing) {
    return encoded.join(' ')
  }
  return encoded.length ? `${existing} ${encoded.join(' ')}` : existing
}

function quoteParameter(value: string): string {
  return value.replace(/'/g, "'\\''")
}

/**
 * Trusted executable paths come from verified artifact identity, never from a repo cwd,
 * remote text, or a wire value. Reject anything that cannot survive both quoting layers.
 */
function assertSafeCliPath(cliPath: string): void {
  if (!cliPath || /[\r\n\0]/.test(cliPath)) {
    throw new Error('CNB CLI path contains a line break or NUL')
  }
  // Verified artifact identity always yields an absolute path (guest or native, whichever host).
  if (!posix.isAbsolute(cliPath) && !win32.isAbsolute(cliPath)) {
    throw new Error('CNB CLI path must be absolute')
  }
  if (/(?:^|[/\\])\.\.?(?:[/\\]|$)/.test(cliPath)) {
    throw new Error('CNB CLI path contains a relative traversal segment')
  }
  // cmd/powershell metacharacters cannot be safely quoted on the helper shell layer.
  if (/[;&|<>$`!^%]/.test(cliPath)) {
    throw new Error('CNB CLI path contains an unquotable shell metacharacter')
  }
  if (/^\s|\s$/.test(cliPath)) {
    throw new Error('CNB CLI path has leading or trailing whitespace')
  }
  // A trailing backslash escapes cmd's closing quote under the POSIX sh Git actually uses.
  if (cliPath.endsWith('\\')) {
    throw new Error('CNB CLI path ends with a backslash')
  }
}

/**
 * Build the helper command Git will hand to a shell. Git for Windows and WSL guests both run
 * credential helpers through a POSIX sh, so every shell uses posix quoting; the `cmd` and
 * `powershell` spellings are kept for callers that have explicitly chosen them, using the
 * respective quoting helper. The `!` prefix and the trailing subcommand are fixed.
 * The leading `unset` drops external token overrides inside the helper's own shell only, so
 * the displayed account and the account reading private repos stay identical.
 */
function helperCommand(cliPath: string, shell: 'posix' | 'cmd' | 'powershell'): string {
  assertSafeCliPath(cliPath)
  const quoted =
    shell === 'cmd'
      ? quoteCmdDoubleQuoted(cliPath)
      : shell === 'powershell'
        ? quotePowerShellLiteral(cliPath)
        : quotePosixShell(cliPath)
  return `${CNB_CREDENTIAL_HELPER_PREFIX}unset ${CNB_CHILD_TOKEN_ENV_KEYS.join(' ')}; ${quoted} ${CNB_CREDENTIAL_SUBCOMMAND}`
}

export type CnbGitCredentialShell = 'posix' | 'cmd' | 'powershell'

/**
 * The three fixed config entries: reset the host's helper chain, install the scoped
 * `cnb git-credential` helper, then enable per-path credentials. Only the trusted
 * executable path is dynamic.
 */
export function cnbGitCredentialEnv(input: {
  existingParameters?: string
  cliPath: string
  shell: CnbGitCredentialShell
  host?: string
}): { GIT_CONFIG_PARAMETERS: string } {
  void input.host
  const entries = [
    { key: CNB_CREDENTIAL_HELPER_KEY, value: '' },
    {
      key: CNB_CREDENTIAL_HELPER_KEY,
      value: helperCommand(input.cliPath, input.shell)
    },
    { key: CNB_CREDENTIAL_USE_HTTP_PATH_KEY, value: 'true' }
  ]
  return {
    GIT_CONFIG_PARAMETERS: encodeGitConfigParameters(input.existingParameters, entries)
  }
}

/**
 * Merge the CNB config into a subprocess env. Preserves any existing `GIT_CONFIG_PARAMETERS`
 * and the indexed `GIT_CONFIG_COUNT/KEY_n/VALUE_n` protocol. Forward the opaque
 * configuration only when the verified helper lives in the target WSL guest.
 */
export function withCnbGitCredentialEnv(
  env: NodeJS.ProcessEnv,
  config: {
    cliPath: string
    shell: CnbGitCredentialShell
    host?: string
    platform?: NodeJS.Platform
    target?: 'native' | 'wsl'
  }
): NodeJS.ProcessEnv & { GIT_CONFIG_PARAMETERS: string } {
  const existing = env[CNB_GIT_CONFIG_PARAMETERS_KEY]
  const addition = cnbGitCredentialEnv({
    ...(typeof existing === 'string' ? { existingParameters: existing } : {}),
    cliPath: config.cliPath,
    shell: config.shell,
    ...(config.host ? { host: config.host } : {})
  })
  const next: NodeJS.ProcessEnv & { GIT_CONFIG_PARAMETERS: string } = { ...env, ...addition }
  const platform = config.platform ?? process.platform
  if (platform === 'win32') {
    const keys = (next.WSLENV ?? process.env.WSLENV ?? '')
      .split(':')
      .filter((token) => token && token.split('/')[0] !== CNB_GIT_CONFIG_PARAMETERS_KEY)
    if (config.target === 'wsl') {
      keys.push(`${CNB_GIT_CONFIG_PARAMETERS_KEY}/u`)
    }
    if (keys.length || next.WSLENV !== undefined || process.env.WSLENV !== undefined) {
      next.WSLENV = keys.join(':')
    }
  }
  return next
}

/** Whether an env already carries the domain-limited CNB helper (avoids double injection). */
export function hasCnbGitCredentialEnv(env: NodeJS.ProcessEnv | Record<string, string>): boolean {
  return (env[CNB_GIT_CONFIG_PARAMETERS_KEY] ?? '').includes(CNB_CREDENTIAL_HELPER_KEY)
}

/** Drop external CNB token overrides from a CNB-spawned child; keep the OS user's HOME. */
export function scrubCnbChildTokenEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = { ...env }
  for (const key of CNB_CHILD_TOKEN_ENV_KEYS) {
    delete next[key]
  }
  return next
}
