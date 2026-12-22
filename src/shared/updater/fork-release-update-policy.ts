import { compareAppVersions } from '../app-lifecycle/identity/app-version'

/** The fork ships unsigned Windows installers with a replaceable official-release source. */

const FORK_RELEASE_VERSION = /^\d+\.\d+\.\d+-[ab][1-9]\d*$/
const FORK_B_RELEASE_VERSION = /^(\d+\.\d+\.\d+)-b([1-9]\d*)$/
const FORK_APP_ID = 'com.wojzj57.orca'

export const FORK_RELEASE_REPOSITORY = 'wojzj57/orca'
export const FORK_RELEASE_CHANNEL = 'stable'
export const FORK_RELEASE_TARGET = 'win32-x64'
export const FORK_RELEASE_PRODUCT = FORK_APP_ID
export const FORK_RELEASE_MANIFEST_SCHEMA_VERSION = 1
export const FORK_INSTALLER_NAME = 'orca-windows-setup.exe'
export const FORK_UPDATE_MANIFEST_NAME = 'latest.yml'
export const FORK_UPDATE_MANIFEST_SIGNATURE_NAME = 'latest.yml.sig'
export const FORK_UPDATE_CHECKSUMS_NAME = 'SHA256SUMS'
export const FORK_UPDATER_CACHE_DIR_NAME = 'orca-fork-updater'

export type ParsedForkBVersion = { baseVersion: string; number: number; tag: string }

export function isForkReleaseVersion(version: string): boolean {
  return FORK_RELEASE_VERSION.test(version)
}

export function forkReleaseAppId(env = process.env): string {
  return env.ORCA_FORK_RELEASE === '1' ? FORK_APP_ID : 'com.stablyai.orca'
}

/** Only the public b series can enter the Fork update strategy; a series always installs manually. */
export function parseForkBVersion(version: string): ParsedForkBVersion | null {
  const match = FORK_B_RELEASE_VERSION.exec(version)
  return match
    ? {
        baseVersion: match[1],
        number: Number(match[2]),
        tag: `v${match[1]}-b${match[2]}`
      }
    : null
}

export function isForkBVersion(version: string): boolean {
  return parseForkBVersion(version) !== null
}

export function getForkReleaseUrl(tag: string): string {
  return `https://github.com/${FORK_RELEASE_REPOSITORY}/releases/tag/${encodeURIComponent(tag)}`
}

export function getForkReleaseDownloadUrl(tag: string, assetName?: string): string {
  const base = `https://github.com/${FORK_RELEASE_REPOSITORY}/releases/download/${encodeURIComponent(tag)}`
  return assetName ? `${base}/${encodeURIComponent(assetName)}` : base
}

/**
 * Fork release numbers are ordinals, while semver ranks `b10` below `b9` as an ASCII identifier.
 * Restrict numeric ordering to public b versions so official and prerelease strings stay untouched.
 */
export function compareForkBVersions(left: string, right: string): number | null {
  const a = parseForkBVersion(left)
  const b = parseForkBVersion(right)
  if (!a || !b) {
    return null
  }
  const core = compareAppVersions(a.baseVersion, b.baseVersion)
  return core !== 0 ? core : Math.sign(a.number - b.number)
}

/** Legacy manual-install gate for a-series and pre-strategy builds. */
export function arePublicUpdatesDisabled(version: string): boolean {
  return isForkReleaseVersion(version) && !isForkBVersion(version)
}
