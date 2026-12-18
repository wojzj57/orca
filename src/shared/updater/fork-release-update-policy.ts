/** The fork ships unsigned Windows installers without a public update feed. */

const FORK_RELEASE_VERSION = /^\d+\.\d+\.\d+-[ab][1-9]\d*$/
const FORK_APP_ID = 'com.wojzj57.orca'

export function isForkReleaseVersion(version: string): boolean {
  return FORK_RELEASE_VERSION.test(version)
}

export function forkReleaseAppId(env = process.env): string {
  return env.ORCA_FORK_RELEASE === '1' ? FORK_APP_ID : 'com.stablyai.orca'
}

export function arePublicUpdatesDisabled(version: string): boolean {
  return isForkReleaseVersion(version)
}
