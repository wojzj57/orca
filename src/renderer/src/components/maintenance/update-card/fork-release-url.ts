import { getReleaseNotesUrlForVersion } from '../../../../../shared/updater/release-channel'
import {
  getForkReleaseUrl,
  isForkBVersion
} from '../../../../../shared/updater/fork-release-update-policy'

/** Fork b releases never link to the upstream release list. */
export function updateReleaseNotesUrl(version: string | null): string {
  return version && isForkBVersion(version)
    ? getForkReleaseUrl(`v${version}`)
    : getReleaseNotesUrlForVersion(version)
}
