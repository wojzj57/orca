import type { ElectronAutoUpdater } from '../electron-updater-loader'
import type { UpdateStatus } from '#shared/updater/update-status-types'
import { updaterCodedMessage } from '#shared/updater/updater-failure-copy'
import { compareForkBVersions } from '#shared/updater/fork-release-update-policy'
import type { ForkUpdateManager } from './fork-update-manager'
import {
  forkInstallerPath,
  isolateForkUpdaterCache,
  verifyCachedForkInstaller
} from './fork-update-cache'

export type ForkDownloadHooks = {
  getStatus: () => UpdateStatus
  sendStatus: (status: UpdateStatus) => void
  setAvailableVersion: (version: string) => void
  isDownloadInFlight: () => boolean
  setDownloadInFlight: (value: boolean) => void
}

/**
 * electron-updater 6.8.12 compares with semver.gt, which ranks `b10` below `b9`.
 * Fork releases are ordinals, so the injected Fork strategy owns the version decision and
 * the native instance is scoped to this verified candidate only. app.getVersion() stays b9.
 */
export function acceptsForkUpdateTarget(current: string, target: string): boolean {
  const order = compareForkBVersions(current, target)
  return order !== null && order < 0
}

/** No native download until trust, numeric ordering and the exact cache/install file all hold. */
export async function runVerifiedForkUpdateDownload(
  fork: ForkUpdateManager,
  autoUpdater: ElectronAutoUpdater,
  hooks: ForkDownloadHooks
): Promise<void> {
  if (hooks.isDownloadInFlight()) {
    return
  }
  hooks.setDownloadInFlight(true)
  try {
    const trusted = await fork.prepareDownload()
    if (!trusted || hooks.getStatus().state !== 'available') {
      fork.discardDownload()
      return
    }
    const download = fork.getTrustedDownload()
    const identity = download?.identity ?? null
    if (!identity || !fork.isDownloadedPackageTrusted(identity)) {
      fork.discardDownload()
      return
    }
    const installerPath = forkInstallerPath()
    const cachedInstallerValid = await verifyCachedForkInstaller(identity)
    const feed = fork.getFeedOptions()
    if (!feed) {
      fork.discardDownload()
      return
    }
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.allowDowngrade = false
    autoUpdater.disableDifferentialDownload = true
    isolateForkUpdaterCache(autoUpdater)
    autoUpdater.setFeedURL(feed)
    if (!acceptsForkUpdateTarget(fork.currentVersion(), trusted.manifest.version)) {
      fork.discardDownload()
      return
    }
    // Instance-scoped comparator: only this Fork updater instance gets the numeric ordering.
    Object.assign(autoUpdater, {
      isUpdateAvailable: (info: { version: string }) =>
        Promise.resolve(
          info.version === trusted.manifest.version &&
            acceptsForkUpdateTarget(fork.currentVersion(), info.version)
        )
    })
    const checkResult = await autoUpdater.checkForUpdates()
    if (
      !checkResult?.isUpdateAvailable ||
      checkResult.updateInfo.version !== trusted.manifest.version
    ) {
      fork.discardDownload()
      hooks.sendStatus({ state: 'not-available' })
      return
    }
    hooks.sendStatus({ state: 'downloading', percent: 0, version: trusted.manifest.version })
    let downloadedFiles: string[] = []
    if (!cachedInstallerValid) {
      downloadedFiles = await autoUpdater.downloadUpdate()
    }
    const usedInstallerPath = cachedInstallerValid ? installerPath : downloadedFiles[0]
    if (
      usedInstallerPath !== installerPath ||
      !fork.isDownloadedPackageTrusted(identity) ||
      !(await verifyCachedForkInstaller(identity))
    ) {
      fork.discardDownload()
      hooks.sendStatus({
        state: 'error',
        ...updaterCodedMessage('forkUpdateVerificationFailed')
      })
      return
    }
    hooks.setAvailableVersion(trusted.manifest.version)
    hooks.sendStatus({ state: 'downloaded', version: trusted.manifest.version })
  } catch (error) {
    fork.discardDownload()
    hooks.sendStatus({
      state: 'error',
      ...updaterCodedMessage('forkUpdateVerificationFailed'),
      message: String((error as Error)?.message ?? error)
    })
  } finally {
    hooks.setDownloadInFlight(false)
  }
}

/** Auto mode and explicit downloads share the one verified Fork entry; no separate weak path. */
export function startForkUpdateDownload(
  fork: ForkUpdateManager,
  automatic: boolean,
  status: { current: UpdateStatus; send: (next: UpdateStatus) => void },
  available: {
    version: string | null
    isDownloadInFlight: boolean
    offer: (version: string) => void
    beginDownload: (version: string, automatic: boolean) => void
    endDownload: () => void
  },
  autoUpdater: ElectronAutoUpdater
): boolean {
  if (!fork.isApplicable()) {
    return false
  }
  if (status.current.state !== 'available') {
    return true
  }
  void runVerifiedForkUpdateDownload(fork, autoUpdater, {
    getStatus: () => status.current,
    sendStatus: (next) => status.send(next),
    setAvailableVersion: (version) => available.offer(version),
    isDownloadInFlight: () => available.isDownloadInFlight,
    setDownloadInFlight: (value) =>
      value ? available.beginDownload(available.version ?? '', automatic) : available.endDownload()
  })
  return true
}
