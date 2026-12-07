import { describe, expect, it } from 'vitest'
import {
  cnbGitCredentialEnv,
  encodeGitConfigParameters,
  scrubCnbChildTokenEnv,
  withCnbGitCredentialEnv,
  CNB_CREDENTIAL_HELPER_KEY,
  CNB_CREDENTIAL_USE_HTTP_PATH_KEY,
  CNB_GIT_CONFIG_PARAMETERS_KEY
} from './cnb-git-credential-config'

// Each COMPLETE `key=value` is ONE single-quoted Git parameter (`'key=value'`) — the Git 2.25
// baseline form. sq_dequote keeps backslashes/double quotes literal and expands a single quote
// written as '\''. Git appends the credential operation (get) and only treats a value with a
// leading `!` as a shell command. These strings were verified against real `git credential fill`.
const HELPER = CNB_CREDENTIAL_HELPER_KEY
const USE_HTTP_PATH = CNB_CREDENTIAL_USE_HTTP_PATH_KEY
// The helper unsets external token overrides inside its own shell, so saved login is authoritative.
const UNSET =
  '!unset CNB_TOKEN CNB_ACCESS_TOKEN CNB_AUTH_TOKEN CNB_API_TOKEN CNB_TOKEN_FILE CNB_SITE_OVERRIDE ' +
  'CNB_TOKEN_FOR_CODEBUDDY AGENTOS_RUNTIME_ID WORKBUDDY_TOKEN_URL_CNB_APP; '

describe('encodeGitConfigParameters', () => {
  it('keeps existing parameters verbatim and appends after them', () => {
    const existing = "'user.name'='Prev User' 'core.autocrlf'='false'"
    const result = encodeGitConfigParameters(existing, [{ key: HELPER, value: '' }])
    expect(result).toBe(
      "'user.name'='Prev User' 'core.autocrlf'='false' 'credential.https://cnb.cool.helper='"
    )
  })

  it('encodes a complete key=value as one single-quoted parameter', () => {
    expect(encodeGitConfigParameters(undefined, [{ key: 'foo.bar', value: 'hello world' }])).toBe(
      "'foo.bar=hello world'"
    )
  })

  it('encodes a value single quote as the four-character seq that Git parses back', () => {
    expect(encodeGitConfigParameters(undefined, [{ key: 'foo.bar', value: "it's" }])).toBe(
      "'foo.bar=it'\\''s'"
    )
  })

  it('leaves backslashes and double quotes literal inside the parameter layer', () => {
    expect(encodeGitConfigParameters(undefined, [{ key: 'foo.bar', value: 'C:\\a b\\c"d' }])).toBe(
      "'foo.bar=C:\\a b\\c\"d'"
    )
  })
})

describe('cnbGitCredentialEnv', () => {
  it('round-trips a posix path with a space and a single quote through both quoting layers', () => {
    const cliPath = "/opt/My Tools/it's cnb/cnb"
    const { GIT_CONFIG_PARAMETERS } = cnbGitCredentialEnv({
      existingParameters: "'user.name'='Prev User'",
      cliPath,
      shell: 'posix'
    })
    // Layer 2: posix sh single-quotes the path, escaping its apostrophe as '\''.
    // Layer 1: sq_dequote escapes every resulting single quote again as '\''.
    // `!` marks the value as a shell command; Git appends `get` itself, so no `get` here.
    expect(GIT_CONFIG_PARAMETERS).toBe(
      "'user.name'='Prev User' " +
        `'${HELPER}=' ` +
        `'${HELPER}=${UNSET}'\\''/opt/My Tools/it'\\''\\'\\'''\\''s cnb/cnb'\\'' git-credential' ` +
        `'${USE_HTTP_PATH}=true'`
    )
    // Reset, then the helper, then useHttpPath; existing parameter survives.
    expect(GIT_CONFIG_PARAMETERS.startsWith("'user.name'='Prev User' ")).toBe(true)
    expect(GIT_CONFIG_PARAMETERS).toContain(`'${HELPER}='`)
    expect(GIT_CONFIG_PARAMETERS.endsWith(`'${USE_HTTP_PATH}=true'`)).toBe(true)
    // Git appends the operation; including it here would produce `git-credential get get`.
    expect(GIT_CONFIG_PARAMETERS).not.toContain('git-credential get')
  })

  it('double-quotes a Windows cmd path with a space and an embedded quote', () => {
    const { GIT_CONFIG_PARAMETERS } = cnbGitCredentialEnv({
      cliPath: 'C:\\Program Files\\it"s cnb\\cnb.exe',
      shell: 'cmd'
    })
    expect(GIT_CONFIG_PARAMETERS).toBe(
      `'${HELPER}=' ` +
        `'${HELPER}=${UNSET}"C:\\Program Files\\it""s cnb\\cnb.exe" git-credential' ` +
        `'${USE_HTTP_PATH}=true'`
    )
  })

  it('unsets external token overrides inside the helper shell only', () => {
    const env: NodeJS.ProcessEnv = {
      CNB_NPC_NAME: 'CodeBuddy',
      CNB_TOKEN_FOR_CODEBUDDY: 'external',
      AGENTOS_RUNTIME_ID: 'sandbox',
      WORKBUDDY_TOKEN_URL_CNB_APP: 'https://example.invalid/workbuddy',
      HOME: '/home/dev',
      CNB_API_ENDPOINT: 'https://api.cnb.cool'
    }
    const { GIT_CONFIG_PARAMETERS, ...inherited } = withCnbGitCredentialEnv(env, {
      cliPath: '/usr/local/bin/cnb',
      shell: 'posix',
      platform: 'linux'
    })
    expect(GIT_CONFIG_PARAMETERS).toContain(UNSET)
    expect(inherited).toEqual(env)
  })

  it('adds only the fixed cnb.cool host keys, never unrelated hosts', () => {
    const { GIT_CONFIG_PARAMETERS } = cnbGitCredentialEnv({
      cliPath: '/usr/local/bin/cnb',
      shell: 'posix'
    })
    expect(GIT_CONFIG_PARAMETERS).not.toContain('github.com')
    expect(GIT_CONFIG_PARAMETERS).not.toContain('gitlab.com')
    const keys = GIT_CONFIG_PARAMETERS.match(/'(credential\.[^'=]+)=/g)?.map((m) =>
      m.slice(1, m.indexOf('='))
    )
    expect(keys).toEqual([HELPER, HELPER, USE_HTTP_PATH])
  })

  it('rejects paths that cannot be safely quoted', () => {
    for (const cliPath of [
      '/usr/local/bin/cnb\nrm -rf /',
      '/usr/local/bin/cnb\0evil',
      '/usr/local/bin/cnb && echo pwned',
      '/usr/local/bin/cnb %CD%',
      'relative/cnb',
      '/usr/local/bin/../bin/cnb',
      'C:\\Program Files\\cnb\\'
    ]) {
      expect(() => cnbGitCredentialEnv({ cliPath, shell: 'posix' })).toThrow()
    }
  })
})

describe('withCnbGitCredentialEnv', () => {
  it('preserves an existing GIT_CONFIG_PARAMETERS and the indexed protocol', () => {
    const env = {
      [CNB_GIT_CONFIG_PARAMETERS_KEY]: "'user.name'='Prev User'",
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.autocrlf',
      GIT_CONFIG_VALUE_0: 'false',
      WSLENV: 'GIT_CONFIG_COUNT:OTHER'
    }
    const next = withCnbGitCredentialEnv(env, {
      cliPath: '/usr/local/bin/cnb',
      shell: 'posix',
      platform: 'linux'
    })
    expect(next.GIT_CONFIG_PARAMETERS?.startsWith("'user.name'='Prev User' ")).toBe(true)
    expect(next.GIT_CONFIG_COUNT).toBe('1')
    expect(next.GIT_CONFIG_KEY_0).toBe('core.autocrlf')
    expect(next.GIT_CONFIG_VALUE_0).toBe('false')
    expect(next.WSLENV).toBe('GIT_CONFIG_COUNT:OTHER')
  })

  it('forwards only the guest helper and keeps its configuration opaque at the WSL boundary', () => {
    const env: NodeJS.ProcessEnv = { WSLENV: 'GIT_CONFIG_COUNT:GIT_CONFIG_PARAMETERS/wp:OTHER' }
    const native = withCnbGitCredentialEnv(env, {
      cliPath: 'C:\\Program Files\\cnb\\cnb.exe',
      shell: 'cmd',
      platform: 'win32',
      target: 'native'
    })
    const guest = withCnbGitCredentialEnv(env, {
      cliPath: '/usr/local/bin/cnb',
      shell: 'posix',
      platform: 'win32',
      target: 'wsl'
    })
    expect(native.WSLENV).toBe('GIT_CONFIG_COUNT:OTHER')
    expect(guest.WSLENV).toBe('GIT_CONFIG_COUNT:OTHER:GIT_CONFIG_PARAMETERS/u')
    expect(guest.GIT_CONFIG_PARAMETERS).toContain('/usr/local/bin/cnb')
  })
})

describe('scrubCnbChildTokenEnv', () => {
  it('removes only CNB token overrides and keeps HOME/USERPROFILE plus unrelated env', () => {
    const env = {
      CNB_TOKEN: 'external',
      CNB_ACCESS_TOKEN: 'external',
      CNB_AUTH_TOKEN: 'external',
      CNB_API_TOKEN: 'external',
      CNB_TOKEN_FILE: '/tmp/token',
      CNB_SITE_OVERRIDE: 'https://evil.example',
      CNB_TOKEN_FOR_CODEBUDDY: 'external',
      AGENTOS_RUNTIME_ID: 'sandbox',
      WORKBUDDY_TOKEN_URL_CNB_APP: 'https://example.invalid/workbuddy',
      CNB_API_ENDPOINT: 'https://api.cnb.cool',
      HOME: '/home/dev',
      USERPROFILE: 'C:\\Users\\dev',
      PATH: '/usr/bin:/bin',
      GH_TOKEN: 'keep-me'
    }
    const next = scrubCnbChildTokenEnv(env)
    expect(next).toEqual({
      CNB_API_ENDPOINT: 'https://api.cnb.cool',
      HOME: '/home/dev',
      USERPROFILE: 'C:\\Users\\dev',
      PATH: '/usr/bin:/bin',
      GH_TOKEN: 'keep-me'
    })
    expect(env.CNB_TOKEN).toBe('external')
  })
})
