import { EventEmitter } from 'node:events'
import type * as FsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { createDetachedNativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import type * as Identity from '../fork-release/fork-build-identity'
import { getForkReleaseConfig } from '../fork-release/fork-release-config'

const app = Object.assign(new EventEmitter(), {
  isPackaged: true,
  getVersion: (): string => '1.4.322-b1',
  getPath: () => tmpdir()
})
const powerMonitor = new EventEmitter()
const native = Object.assign(new EventEmitter(), {
  setFeedURL: vi.fn<(feed: { url: string }) => void>(),
  checkForUpdates: vi.fn(async () => null),
  downloadUpdate: vi.fn(async () => []),
  quitAndInstall: vi.fn()
})
const readText = vi.fn<() => Promise<string | null>>()
const requests: string[] = []
const resolveToken = vi.fn(async () => null)
const listReleases = vi.fn<() => Promise<unknown>>(async () => [
  { tag_name: 'v1.4.322-b2', draft: false, prerelease: false }
])
const publicList = vi.fn(async () => Response.json([]))
const openExternal = vi.fn(async () => {})
let disabled = false
let policyChanged = (): void => {}
const publicPreflight = vi.fn(async () => ({ state: 'ready', tags: ['v1.4.323'] }))
vi.mock('electron', () => ({
  app,
  powerMonitor,
  shell: { openExternal },
  autoUpdater: new EventEmitter(),
  session: {
    fromPartition: () => ({ webRequest: { onBeforeRequest: vi.fn() }, setProxy: async () => {} })
  }
}))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => native }))
vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof FsPromises>()),
  readFile: async (path: string) => {
    if (path.endsWith('orca-fork-identity.json')) {
      const text = await readText()
      if (text !== null) {
        return text
      }
    }
    throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  }
}))
vi.mock('../fork-release/fork-build-identity', async (original) => {
  const actual = await original<typeof Identity>()
  return {
    ...actual,
    isPackagedForkReleaseClient: (
      options: Parameters<typeof actual.isPackagedForkReleaseClient>[0]
    ) =>
      actual.isPackagedForkReleaseClient({
        ...options,
        platform: 'win32',
        arch: 'x64',
        resourcesPath: tmpdir()
      })
  }
})
vi.mock('../releases/updater-release-api-token', () => ({
  resolveReleaseApiToken: async () => null
}))
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({
    fetch: async (url: string) => {
      if (url !== releases) {
        return publicList()
      }
      requests.push(url)
      return Response.json(await listReleases())
    }
  })
}))
vi.mock('../releases/updater-prerelease-feed', () => ({
  fetchNewerReleaseTagsWithReadiness: publicPreflight
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../update-blocked-marker', () => ({ reportUpdateBlockedMarker: async () => {} }))
vi.mock('./windows-update-install-directory', () => ({
  resolveWindowsUpdateInstallDirectory: () => undefined
}))
vi.mock('../../window/app-window-registry', () => ({ mainWindow: () => null }))
vi.mock('../../startup/diagnostics/startup-diagnostics', () => ({ logStartupMilestone: vi.fn() }))
vi.mock('../../orca-profiles/cloud-auth/desktop-client-report', () => ({
  setDesktopReportUpdateStatus: vi.fn()
}))
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({
  getActiveTeamCapabilities: () =>
    disabled ? { teamPolicy: { orgIds: ['test'], disableUpdates: true } } : undefined,
  getActiveTeamProfileScope: () => undefined,
  onTeamCapabilitiesInvalidated: (listener: () => void) => {
    policyChanged = listener
    return () => {}
  }
}))
vi.mock('../releases/updater-emergency-policy', () => ({
  getEmergencyUpdateFloor: () => null,
  watchEmergencyUpdateFloor: () => () => {}
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  disabled = false
  requests.length = 0
  app.removeAllListeners()
  powerMonitor.removeAllListeners()
  native.removeAllListeners()
})
afterEach(() => {
  vi.useRealTimers()
})

const valid = '{"schemaVersion":1,"product":"com.wojzj57.orca"}'
const releases = 'https://api.github.com/repos/wojzj57/orca/releases?per_page=100'
const day = 24 * 60 * 60 * 1000

async function startup(version: string, mode: 'notify' | 'off' | 'auto' = 'notify') {
  app.getVersion = () => version
  const identity = Promise.withResolvers<string | null>()
  readText.mockReturnValue(identity.promise)
  const settings = createDetachedNativeSettingsProjection(tmpdir())
  settings.applySettings({
    ...settings.getSettings(),
    automaticUpdates: mode === 'auto',
    automaticUpdateMode: mode,
    updateDelayDays: 0
  })
  const { scheduleMainWindowAutoUpdaterSetup, ensureAutoUpdaterConfigured } =
    await import('./main-window-updater')
  const { loadUpdaterService } = await import('../updater-service-slot')
  const { registerGitHubReleaseApiAuthHooks } =
    await import('../../github/api/github-release-fetch')
  registerGitHubReleaseApiAuthHooks({ resolveToken, rejectToken: vi.fn(), noteCoreSpend: vi.fn() })
  const start = () => {
    const window = Object.assign(new EventEmitter(), { isDestroyed: () => false })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: deferred setup only needs once() and isDestroyed().
    scheduleMainWindowAutoUpdaterSetup(window as unknown as BrowserWindow, settings)
    return ensureAutoUpdaterConfigured()
  }
  const ready = start()
  const service = await loadUpdaterService()
  await vi.dynamicImportSettled()
  return { identity, service, start, ready, ensureAutoUpdaterConfigured }
}

function expectNoPublicUpdate() {
  expect(publicList).not.toHaveBeenCalled()
  expect(publicPreflight).not.toHaveBeenCalled()
  expect(native.setFeedURL).not.toHaveBeenCalled()
  expect(native.checkForUpdates).not.toHaveBeenCalled()
  expect(native.downloadUpdate).not.toHaveBeenCalled()
  expect(native.quitAndInstall).not.toHaveBeenCalled()
}

it('applies team policy before every Fork entrance and restores daily cadence after re-enabling', async () => {
  disabled = true
  const { identity, service, start, ready } = await startup('1.4.322-b1')
  identity.resolve(valid)
  await ready
  await start()
  service.checkForUpdatesFromMenu()
  service.checkForUpdatesFromMenu({ channel: 'stable', targetTag: 'v1.4.323' })
  service.checkForUpdates()
  await vi.advanceTimersByTimeAsync(day)
  powerMonitor.emit('resume')
  await expect(service.listAvailableReleaseBuilds('stable')).rejects.toMatchObject({
    coded: { messageCode: 'teamUpdatePolicy' }
  })
  expect(service.getUpdateStatus()).toMatchObject({ messageCode: 'teamUpdatePolicy' })
  expect(requests).toEqual([])
  disabled = false
  policyChanged()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(requests).toEqual([releases])
  expectNoPublicUpdate()
})

it.each(['offered', 'pending'])(
  'revokes the %s Fork release when the team disables updates',
  async (phase) => {
    const { identity, service, ready } = await startup('1.4.322-b1')
    identity.resolve(valid)
    await ready
    const pending = Promise.withResolvers<unknown>()
    listReleases.mockReturnValueOnce(pending.promise)
    service.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    const candidate = [{ tag_name: 'v1.4.322-b2', draft: false, prerelease: false }]
    if (phase === 'offered') {
      pending.resolve(candidate)
      await vi.advanceTimersByTimeAsync(0)
      expect(service.getUpdateStatus()).toMatchObject({
        messageCode: 'forkUnsignedOfficialRelease'
      })
    }
    disabled = true
    policyChanged()
    if (phase === 'pending') {
      pending.resolve(candidate)
    }
    await vi.advanceTimersByTimeAsync(day)
    expect(service.getUpdateStatus()).toMatchObject({ messageCode: 'teamUpdatePolicy' })
    const { openForkReleasePage } = await import('../updater-service-slot')
    openForkReleasePage()
    expect(openExternal).not.toHaveBeenCalled()
    expect(requests).toEqual([releases])
  }
)

it('stops at the credential boundary when the team revokes a Fork check', async () => {
  const { identity, service, ready } = await startup('1.4.322-b1')
  identity.resolve(valid)
  await ready
  const credentials = Promise.withResolvers<null>()
  resolveToken.mockReturnValueOnce(credentials.promise)
  service.checkForUpdatesFromMenu()
  expect(resolveToken).toHaveBeenCalledOnce()
  disabled = true
  policyChanged()
  credentials.resolve(null)
  await vi.advanceTimersByTimeAsync(day)
  expect(requests).toEqual([])
  expect(service.getUpdateStatus()).toMatchObject({ messageCode: 'teamUpdatePolicy' })
  expectNoPublicUpdate()
})

it.each([false, true])(
  'cancels checks waiting for identity on final quit (team veto %s)',
  async (veto) => {
    disabled = veto
    const { identity, ready, service, ensureAutoUpdaterConfigured } = await startup('1.4.322-b1')
    const queued = ensureAutoUpdaterConfigured().then(() => service.checkForUpdatesFromMenu())
    const settled = Promise.allSettled([ready, queued])
    app.emit('will-quit')
    identity.resolve(valid)
    await vi.advanceTimersByTimeAsync(day)
    expect((await settled).map((result) => result.status)).toEqual(['rejected', 'rejected'])
    expect(requests).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    expectNoPublicUpdate()
  }
)

it.each(['success', 'failure'])(
  'does not let an old %s clear the new Fork check after re-enabling',
  async (outcome) => {
    const { identity, service, ready } = await startup('1.4.322-b1')
    identity.resolve(valid)
    await ready
    const old = Promise.withResolvers<unknown>()
    const current = Promise.withResolvers<unknown>()
    listReleases.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    service.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    disabled = true
    policyChanged()
    disabled = false
    policyChanged()
    service.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    expect(requests).toEqual([releases, releases])
    if (outcome === 'success') {
      old.resolve([{ tag_name: 'v1.4.322-b99', draft: false, prerelease: false }])
    } else {
      old.reject(new Error('cancelled check'))
    }
    await vi.advanceTimersByTimeAsync(0)
    service.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getUpdateStatus().state).toBe('checking')
    expect(requests).toEqual([releases, releases])
    current.resolve([{ tag_name: 'v1.4.322-b2', draft: false, prerelease: false }])
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getUpdateStatus()).toMatchObject({
      messageCode: 'forkUnsignedOfficialRelease',
      version: '1.4.322-b2'
    })
    expectNoPublicUpdate()
  }
)

it.each(['menu', 'reopen', 'background'])(
  'retries an identity read error on %s and re-arms daily checks',
  async (entry) => {
    const { identity, service, start, ready } = await startup('1.4.322-b1')
    identity.reject(Object.assign(new Error('read failed'), { code: 'EIO' }))
    await ready
    await vi.advanceTimersByTimeAsync(day)
    expect(readText).toHaveBeenCalledTimes(1)
    readText.mockResolvedValue(valid)
    if (entry === 'reopen') {
      await start()
    } else if (entry === 'background') {
      service.checkForUpdates()
    } else {
      service.checkForUpdatesFromMenu()
      service.checkForUpdatesFromMenu()
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(requests).toEqual(entry === 'reopen' ? [] : [releases])
    await vi.advanceTimersByTimeAsync(day)
    expect(requests).toEqual(entry === 'reopen' ? [releases] : [releases, releases])
    expect(readText).toHaveBeenCalledTimes(2)
    expectNoPublicUpdate()
  }
)

it('schedules one daily retry after a failed list and stops on final quit', async () => {
  const { identity, service, ready } = await startup('1.4.322-b1')
  identity.resolve(valid)
  await ready
  listReleases.mockRejectedValueOnce(new Error('unavailable'))
  await vi.advanceTimersByTimeAsync(day)
  expect(service.getUpdateStatus()).toMatchObject({ messageCode: 'forkUpdateVerificationFailed' })
  await vi.advanceTimersByTimeAsync(day - 1)
  expect(requests).toEqual([releases])
  await vi.advanceTimersByTimeAsync(1)
  expect(service.getUpdateStatus()).toMatchObject({ messageCode: 'forkUnsignedOfficialRelease' })
  app.emit('will-quit')
  await vi.advanceTimersByTimeAsync(day)
  powerMonitor.emit('resume')
  expect(requests).toEqual([releases, releases])
  expectNoPublicUpdate()
})

it.each(['1.4.322-a1', '1.4.322-b1'])(
  'excludes %s from public build selection',
  async (version) => {
    const { identity, service, ready } = await startup(version)
    identity.resolve(valid)
    await ready
    expect(await service.listAvailableReleaseBuilds('stable', { force: true })).toEqual([])
    service.checkForUpdatesFromMenu({ channel: 'stable', targetTag: 'v1.4.323' })
    await vi.advanceTimersByTimeAsync(0)
    expect(requests).toEqual([])
    expectNoPublicUpdate()
  }
)

it('shares one delayed b identity across setup, daily checks and the menu, keeping unsigned offers manual', async () => {
  const { identity, service, start, ready } = await startup('1.4.322-b1', 'auto')
  const concurrent = start()
  service.checkForUpdatesFromMenu()
  service.checkForUpdates()
  await vi.advanceTimersByTimeAsync(day)
  expectNoPublicUpdate()
  expect(requests).toEqual([])

  identity.resolve(valid)
  await Promise.all([ready, concurrent])
  await vi.advanceTimersByTimeAsync(day)
  expect(service.getUpdateStatus()).toMatchObject({
    state: 'error',
    messageCode: 'forkUnsignedOfficialRelease',
    forkReleaseUrl: 'https://github.com/wojzj57/orca/releases/tag/v1.4.322-b2'
  })
  expect(requests).toEqual([releases])

  await start()
  service.checkForUpdatesFromMenu()
  service.checkForUpdates()
  await vi.advanceTimersByTimeAsync(0)
  expect(service.getUpdateStatus()).toMatchObject({
    messageCode: 'forkUnsignedOfficialRelease',
    userInitiated: true
  })
  expect(requests).toEqual([releases, releases])
  expect(readText).toHaveBeenCalledTimes(1)
  expectNoPublicUpdate()
})

it.each(['a', 'missing', 'invalid', 'unreadable'])(
  'keeps %s manual even after repeated setup',
  async (kind) => {
    const { identity, service, start, ready } = await startup(
      kind === 'a' ? '1.4.322-a1' : '1.4.322-b1'
    )
    if (kind === 'unreadable') {
      identity.reject(new Error('read failed'))
    } else {
      identity.resolve(kind === 'missing' ? null : kind === 'invalid' ? '{}' : valid)
    }
    await ready
    await start()
    service.checkForUpdatesFromMenu()
    service.checkForUpdates()
    await vi.advanceTimersByTimeAsync(day)
    expect(service.getUpdateStatus()).toMatchObject({ messageCode: 'forkManualInstallOnly' })
    expect(requests).toEqual([])
    expectNoPublicUpdate()
  }
)

it('respects automatic checks being off without disabling the b menu', async () => {
  const { identity, service, ready } = await startup('1.4.322-b1', 'off')
  identity.resolve(valid)
  await ready
  service.checkForUpdates()
  await vi.advanceTimersByTimeAsync(day)
  expect(requests).toEqual([])
  service.checkForUpdatesFromMenu()
  await vi.advanceTimersByTimeAsync(0)
  expect(requests).toEqual([releases])
  expectNoPublicUpdate()
})

it.each(['1.4.322', '1.4.322-rc.1', 'web'])(
  'keeps the public release feed and menu for %s',
  async (version) => {
    const { service, ready } = await startup(version)
    await ready
    expect(native.setFeedURL).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: 'https://github.com/stablyai/orca/releases/latest/download' })
    )
    service.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    expect(native.setFeedURL).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: 'https://github.com/stablyai/orca/releases/download/v1.4.323'
      })
    )
    expect(native.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(requests).toEqual([])
  }
)

it('requires explicit signature configuration even with an injected verifier', () => {
  const signatureVerifier = { verify: async () => true }
  expect(getForkReleaseConfig().signatureConfigured).toBe(false)
  expect(getForkReleaseConfig({ signatureVerifier }).signatureConfigured).toBe(false)
})
