import metadata from '../../../package.json' with { type: 'json' }
import { isForkReleaseVersion } from '../../../src/shared/updater/fork-release-update-policy.ts'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from '../../../src/main/persistence/profile-state/database/profile-state-database-schema.ts'
import { matchesOfficialPair } from './recovery-evidence.mjs'

export function profileCapability(
  { paths, target, sourceVersion, pairedPackage: pkg, recoveryPoint },
  snapshot
) {
  const { schemaVersion, profileIds, identityDomains } = snapshot.facts
  const { version, sha256 } = target
  const entries = snapshot.manifest.entries.filter((entry) => entry.root === 'userData')
  if (
    !pkg?.verified ||
    pkg.kind !== 'officialBaseline' ||
    pkg.sha256 !== sha256 ||
    pkg.version !== version ||
    pkg.signature !== 'signed' ||
    version !== metadata.version ||
    !isForkReleaseVersion(sourceVersion) ||
    sourceVersion.split('-')[0] !== version ||
    !matchesOfficialPair(paths.recoveryRoot, pkg) ||
    !pkg.point?.verified ||
    pkg.point.id !== recoveryPoint.id ||
    pkg.point.manifestPath !== recoveryPoint.manifestPath ||
    pkg.point.inventoryHash !== recoveryPoint.inventoryHash ||
    schemaVersion !== PROFILE_STATE_DATABASE_SCHEMA_VERSION ||
    !profileIds.length ||
    !identityDomains.length ||
    !entries.some((entry) => entry.relativePath === 'orca-profile-index.json') ||
    !profileIds.every((id) =>
      entries.some(
        (entry) =>
          entry.kind === 'sqlite-primary' &&
          entry.profileId === id &&
          entry.relativePath === `profiles/${id}/profile-state.db`
      )
    )
  ) {
    return null
  }
  return {
    buildId: version,
    packageSha256: sha256,
    snapshotId: recoveryPoint.id,
    inventoryHash: recoveryPoint.inventoryHash,
    schemaVersion,
    profileIds,
    identityDomains
  }
}
