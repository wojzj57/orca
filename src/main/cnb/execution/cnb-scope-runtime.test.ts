import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  CnbAccountScope,
  CnbScopeLoginEvent
} from '../../../shared/cnb/contracts/cnb-global-account'
import { CNB_CLI_ARTIFACTS } from '../../../shared/cnb/contracts/cnb-cli-contract'
import { readCnbScopeStatus, runCnbScopeLogin } from './cnb-scope-runtime'

const harness = vi.hoisted(() => ({
  uid: '1000',
  readProfile: vi.fn(),
  login: vi.fn()
}))

vi.mock('../../wsl/discovery/distro-catalog', () => ({
  listWslDistrosAsync: async () => ['Ubuntu']
}))
vi.mock('../../wsl/execution/wsl-runner', () => ({
  runWslProcess: async () => ({
    environmentResolved: true,
    code: 0,
    stdout: `${harness.uid}\n${harness.uid === '1000' ? 'alice' : 'bob'}\n`
  })
}))
vi.mock('./cnb-cli-discovery', () => ({
  resolveCnbCliEligibility: async () => ({
    ok: true,
    identity: {
      executablePath: '/usr/bin/cnb',
      signature: 'test',
      sha256: CNB_CLI_ARTIFACTS[1].sha256,
      artifact: CNB_CLI_ARTIFACTS[1]
    }
  })
}))
vi.mock('./cnb-command-runtime', () => ({ runCnbCommand: harness.readProfile }))
vi.mock('./cnb-login-runtime', () => ({ runCnbLogin: harness.login }))

const scope: CnbAccountScope = {
  target: { kind: 'local' },
  location: { kind: 'wsl', distro: 'Ubuntu' }
}

describe('WSL CNB account ownership', () => {
  beforeEach(() => {
    harness.uid = '1000'
    harness.readProfile.mockReset()
    harness.login.mockReset()
  })

  it('reuses only a fresh status for the same guest user and paired connection', async () => {
    const pairedScope: CnbAccountScope = {
      target: { kind: 'environment', environmentId: 'cache-test-server' },
      location: { kind: 'environment-wsl', environmentId: 'cache-test-server', distro: 'Ubuntu' }
    }
    const read = (cacheConnectionId: string, force = false) =>
      readCnbScopeStatus({
        scope: pairedScope,
        endpointIsEnvironment: true,
        cacheConnectionId,
        force
      })
    const profile = (username: string) => ({
      ok: true,
      value: { userId: username, username }
    })
    harness.readProfile.mockResolvedValueOnce(profile('alice-first'))
    await expect(read('connection-a')).resolves.toMatchObject({ username: 'alice-first' })

    harness.readProfile.mockResolvedValue(profile('alice-rechecked'))
    await expect(read('connection-a')).resolves.toMatchObject({ username: 'alice-first' })
    await expect(read('connection-a', true)).resolves.toMatchObject({ username: 'alice-rechecked' })

    harness.uid = '1001'
    harness.readProfile.mockResolvedValue(profile('bob'))
    await expect(read('connection-a')).resolves.toMatchObject({ username: 'bob' })

    harness.readProfile.mockResolvedValue(profile('bob-reconnected'))
    await expect(read('connection-b')).resolves.toMatchObject({ username: 'bob-reconnected' })
  })

  it('reads a paired server’s registered guest only on the paired transport', async () => {
    const pairedScope: CnbAccountScope = {
      target: { kind: 'environment', environmentId: 'dev-box' },
      location: { kind: 'environment-wsl', environmentId: 'dev-box', distro: 'Ubuntu' }
    }
    await expect(
      readCnbScopeStatus({ scope: pairedScope, endpointIsEnvironment: false })
    ).resolves.toMatchObject({ state: 'unsupported', error: 'cnb_target_unavailable' })

    harness.readProfile.mockResolvedValueOnce({
      ok: true,
      value: { userId: 'guest-account', username: 'alice-cnb' }
    })
    await expect(
      readCnbScopeStatus({ scope: pairedScope, endpointIsEnvironment: true })
    ).resolves.toMatchObject({
      scope: pairedScope,
      identity: {
        uid: 'wsl:Ubuntu:1000',
        username: 'alice',
        location: { kind: 'wsl', distro: 'Ubuntu' }
      },
      state: 'signed-in',
      username: 'alice-cnb'
    })
  })

  it('discards a profile response if the distro default changes while it is read', async () => {
    harness.readProfile.mockImplementationOnce(async () => {
      harness.uid = '1001'
      return { ok: true, value: { userId: 'old', username: 'alice-cnb' } }
    })

    await expect(readCnbScopeStatus({ scope, endpointIsEnvironment: false })).resolves.toEqual({
      scope,
      identity: null,
      state: 'query-failed',
      error: 'cnb_scope_identity_changed'
    })

    harness.readProfile.mockResolvedValueOnce({
      ok: true,
      value: { userId: 'new', username: 'bob-cnb' }
    })
    await expect(
      readCnbScopeStatus({ scope, endpointIsEnvironment: false })
    ).resolves.toMatchObject({
      identity: { uid: 'wsl:Ubuntu:1001', username: 'bob' },
      state: 'signed-in',
      username: 'bob-cnb'
    })
  })

  it('never completes a login using the newly selected default user’s session', async () => {
    harness.readProfile
      .mockResolvedValueOnce({ ok: false, code: 'cnb_login_required' })
      .mockResolvedValue({ ok: true, value: { userId: 'new', username: 'bob-cnb' } })
    harness.login.mockImplementationOnce(async () => {
      harness.uid = '1001'
      return { ok: true, value: undefined }
    })

    const events: CnbScopeLoginEvent[] = []
    await runCnbScopeLogin({
      scope,
      endpointIsEnvironment: false,
      emit: (event) => events.push(event)
    })
    expect(events).toEqual([{ kind: 'failed', code: 'cnb_scope_identity_changed' }])
  })
})
