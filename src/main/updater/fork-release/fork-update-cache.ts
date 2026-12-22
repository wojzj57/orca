import { stat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppCacheDir } from 'electron-updater/out/AppAdapter'
import type { ElectronAutoUpdater } from '../electron-updater-loader'
import {
  FORK_INSTALLER_NAME,
  FORK_UPDATER_CACHE_DIR_NAME
} from '../../../shared/updater/fork-release-update-policy'
import { sha256FromInstaller, sha512FromInstaller } from './fork-release-manifest'
import type { ForkArtifactIdentity } from './fork-update-policy'

/** Lazy.value is a supported instance seam: only this Fork updater reads the isolated cache name. */
export function isolateForkUpdaterCache(autoUpdater: ElectronAutoUpdater): void {
  // The packaged config is inert (127.0.0.1 feed), so no async disk read is needed to override it.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Lazy.value is the supported instance seam for the isolated cache name.
  const internals = autoUpdater as ElectronAutoUpdater & {
    configOnDisk: { value: Promise<unknown> }
  }
  internals.configOnDisk.value = Promise.resolve({
    provider: 'generic',
    url: 'https://127.0.0.1/fork-updates-disabled/',
    updaterCacheDirName: FORK_UPDATER_CACHE_DIR_NAME
  })
}

/** The exact pending file of the isolated native instance, not a guessed or official cache path. */
export function forkInstallerPath(): string {
  return join(getAppCacheDir(), FORK_UPDATER_CACHE_DIR_NAME, 'pending', FORK_INSTALLER_NAME)
}

export function forkPendingDir(): string {
  return join(getAppCacheDir(), FORK_UPDATER_CACHE_DIR_NAME, 'pending')
}

/** A cached package is usable only when both digests and the exact size match the verified identity. */
export async function verifyCachedForkInstaller(
  identity: ForkArtifactIdentity,
  readBytes: (path: string) => Promise<Uint8Array> = async (path) =>
    new Uint8Array(await readFile(path))
): Promise<boolean> {
  const path = forkInstallerPath()
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size !== identity.installerSize) {
      return false
    }
    const bytes = await readBytes(path)
    return (
      sha512FromInstaller(bytes) === identity.installerSha512 &&
      sha256FromInstaller(bytes) === identity.installerSha256
    )
  } catch {
    return false
  }
}
