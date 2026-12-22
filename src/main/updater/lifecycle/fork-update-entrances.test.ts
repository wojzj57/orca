import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as ForkUpdateManagerModule from '../fork-release/fork-update-manager'
import { isForkBVersion } from '../../../shared/updater/fork-release-update-policy'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ForkUpdateSource } from '../fork-release/fork-update-source'
import type * as NudgeCampaign from '../nudges/nudge-campaign'
import type * as PrereleaseFeed from '../releases/updater-prerelease-feed'

const { autoUpdater, app, shell, forkSource, forkVerifier, forkIdentityResources } =
  await vi.hoisted(async () => {
    const { EventEmitter } = await import('node:events')
    return {
      autoUpdater: Object.assign(new EventEmitter(), {
        setFeedURL: vi.fn(),
        checkForUpdates: vi.fn<() => Promise<unknown>>(async () => undefined),
        downloadUpdate: vi.fn(async () => []),
        quitAndInstall: vi.fn()
      }),
      app: Object.assign(new EventEmitter(), {
        isPackaged: true,
        getVersion: (): string => '1.0.0',
        getPath: () => 'C:/tmp/orca-user-data'
      }),
      shell: { openExternal: vi.fn(async () => undefined) },
      forkSource: {
        listReleases: vi.fn(async (): Promise<{ candidates: unknown[] }> => ({ candidates: [] })),
        fetchReleaseArtifacts: vi.fn(async () => null)
      },
      forkVerifier: { verify: vi.fn(async () => true) },
      forkIdentityResources: (await import('node:fs')).mkdtempSync(
        (await import('node:path')).join((await import('node:os')).tmpdir(), 'orca-fork-id-')
      )
    }
  })

vi.mock('electron', () => ({ app, autoUpdater, shell, powerMonitor: new EventEmitter() }))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('../nudges/nudge-campaign', async (original) => ({
  ...(await original<typeof NudgeCampaign>()),
  fetchNudge: async () => null
}))
vi.mock('../releases/updater-prerelease-feed', async (original) => ({
  ...(await original<typeof PrereleaseFeed>()),
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'ready', tags: ['v1.1.0'] })
}))
vi.mock('../fork-release/fork-update-manager', async (original) => {
  const actual = await original<typeof ForkUpdateManagerModule>()
  return {
    ...actual,
    ForkUpdateManager: class extends actual.ForkUpdateManager {
      constructor(deps: ConstructorParameters<typeof actual.ForkUpdateManager>[0] = {}) {
        super({
          ...deps,
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the injected fake implements listReleases/fetchReleaseArtifacts used by the manager.
          source: forkSource as unknown as ForkUpdateSource,
          getVersion: () => app.getVersion(),
          isForkBuild: () =>
            isForkBVersion(app.getVersion()) &&
            existsSync(join(forkIdentityResources, 'orca-fork-identity.json'))
        })
      }
    }
  }
})

import { UpdaterSetup } from './updater-setup'
import { getForkReleaseConfig } from '../fork-release/fork-release-config'

const UPSTREAM_FEED = 'https://github.com/stablyai/orca/releases/latest/download'

function setup(version: string): UpdaterSetup {
  app.getVersion = () => version
  const updater = new UpdaterSetup()
  updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => 'notify' })
  return updater
}

describe('fork update entrances', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    writeFileSync(
      join(forkIdentityResources, 'orca-fork-identity.json'),
      '{"schemaVersion":1,"product":"com.wojzj57.orca"}\n',
      'utf8'
    )
    autoUpdater.removeAllListeners()
    autoUpdater.setFeedURL.mockClear()
    autoUpdater.checkForUpdates.mockClear()
    forkSource.listReleases.mockClear().mockResolvedValue({ candidates: [] })
    forkSource.fetchReleaseArtifacts.mockClear()
  })

  afterEach(() => {
    rmSync(join(forkIdentityResources, 'orca-fork-identity.json'), { force: true })
    vi.useRealTimers()
    app.getVersion = () => '1.0.0'
  })

  it('keeps the official release feed for official versions and never calls the Fork source', async () => {
    for (const version of ['1.4.313', '1.4.313-rc.1', 'web']) {
      const updater = setup(version)
      expect(autoUpdater.setFeedURL).toHaveBeenLastCalledWith(
        expect.objectContaining({ url: UPSTREAM_FEED })
      )
      updater.checkForUpdatesFromMenu()
      await vi.advanceTimersByTimeAsync(0)
      expect(forkSource.listReleases).not.toHaveBeenCalled()
    }
  })

  it('sends every Fork b entrance to the same strategy with zero upstream feed calls', async () => {
    const updater = setup('1.4.313-b9')
    expect(autoUpdater.setFeedURL).not.toHaveBeenCalledWith(
      expect.objectContaining({ url: UPSTREAM_FEED })
    )
    updater.checkForUpdates()
    updater.checkForUpdatesFromMenu()
    updater.checkForUpdates()
    await vi.advanceTimersByTimeAsync(0)
    expect(forkSource.listReleases).toHaveBeenCalledTimes(1)
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  })

  it('keeps a-series fork builds manual-only with no Fork source or upstream feed', async () => {
    const updater = setup('1.4.313-a9')
    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    expect(forkSource.listReleases).not.toHaveBeenCalled()
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    expect(autoUpdater.setFeedURL).not.toHaveBeenCalled()
  })

  it('never reads a remote trust switch from the local config', () => {
    expect(getForkReleaseConfig().signatureConfigured).toBe(false)
    expect(getForkReleaseConfig({ signatureVerifier: forkVerifier }).signatureConfigured).toBe(
      false
    )
  })
})
