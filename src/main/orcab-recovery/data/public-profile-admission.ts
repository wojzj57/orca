import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  ORCA_PROFILE_INDEX_SCHEMA_VERSION
} from '../../../shared/orca-profiles/orca-profiles'
import { SCHEMA_VERSION } from '../../../shared/orca-profiles/constants'
import { normalizeProfileIndex } from '../../orca-profiles/profile-index-schema'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from '../../persistence/profile-state/database/profile-state-database-schema'
import {
  LEGACY_DATA_FILE,
  PROFILE_INDEX_FILE,
  PROFILE_STATE_DATABASE,
  profileDataFile,
  type AuthoritativeLayout
} from './authoritative-layout'
import { compatibilityFacts } from './compatibility-layout'
import { collectInventory } from './inventory'
import { isRecord } from './json-record'
import type { PublicRestoreInput } from './public-restore-admission'
import {
  copyPath,
  entryKey,
  manifestPath,
  readManifest,
  verifyRecoveryPointCopy
} from './recovery-manifest'
import { readProfileJson, sqliteState } from './public-profile-replay'
import { verifyLiveBusinessData } from './restart-business-data'
import type { InventoryEntry, RecoveryFs } from './types'

// Keep the reviewed upstream reader pinned independently of the package version.
const PROFILE_READER = { version: '1.4.323', index: 1, json: 1, sqlite: 3 }

function profileFile(entry: InventoryEntry): boolean {
  const path = entry.relativePath
  return (
    entry.root === 'userData' &&
    (path === PROFILE_INDEX_FILE ||
      path === LEGACY_DATA_FILE ||
      /^profiles\/[^/]+\/(?:profile-state\.db|orca-data\.json)$/.test(path))
  )
}

async function completeProfiles(layout: AuthoritativeLayout, fs: RecoveryFs, paths: Set<string>) {
  const index = normalizeProfileIndex(
    await readProfileJson(fs, join(layout.userDataPath, PROFILE_INDEX_FILE))
  )
  const root = await readProfileJson(fs, join(layout.userDataPath, LEGACY_DATA_FILE))
  const active = index?.activeProfileId ?? DEFAULT_LOCAL_ORCA_PROFILE_ID
  for (const id of layout.profileIds) {
    const profile = index?.profiles.find((summary) => summary.id === id)
    if (
      profile?.kind === 'cloud-linked' &&
      (!profile.cloud?.userId || !profile.cloud.cloudProfileId)
    ) {
      return false
    }
    const legacy = await readProfileJson(fs, profileDataFile(layout, id))
    const fallback = id === DEFAULT_LOCAL_ORCA_PROFILE_ID && active === id && root
    if (!paths.has(`profiles/${id}/${PROFILE_STATE_DATABASE}`)) {
      if (!legacy && !fallback) {
        return false
      }
      continue
    }
    const state = await sqliteState(layout, fs, id)
    if (
      (state.schemaVersion !== undefined && state.schemaVersion !== SCHEMA_VERSION) ||
      (state.profileId !== undefined && state.profileId !== id)
    ) {
      return false
    }
    const sources = [
      state,
      profile,
      profile?.cloud,
      legacy,
      id === DEFAULT_LOCAL_ORCA_PROFILE_ID ? root : undefined
    ]
    for (const key of ['accountId', 'userId', 'cloudProfileId']) {
      const values = sources
        .filter(isRecord)
        .map((source) => source[key])
        .filter((value) => value != null)
      if (values.some((value) => typeof value !== 'string' || !value) || new Set(values).size > 1) {
        return false
      }
    }
  }
  return true
}

async function verifiedProfileManifest(
  fs: RecoveryFs,
  recoveryRoot: string,
  point: { id: string; manifestPath: unknown; inventoryHash: unknown }
) {
  const path = manifestPath(recoveryRoot, point.id)
  if (typeof point.manifestPath !== 'string' || resolve(point.manifestPath) !== resolve(path)) {
    return null
  }
  const directory = join(recoveryRoot, 'points', point.id)
  for (const root of [
    recoveryRoot,
    join(recoveryRoot, 'points'),
    directory,
    join(directory, 'copies')
  ]) {
    const info = await fs.lstat(root)
    if (!info?.isDirectory() || info.isSymbolicLink()) {
      return null
    }
  }
  const file = await fs.lstat(path)
  if (!file?.isFile() || file.isSymbolicLink()) {
    return null
  }
  const manifest = await readManifest(fs, path)
  if (
    !manifest ||
    manifest.id !== point.id ||
    manifest.inventoryHash !== point.inventoryHash ||
    (await verifyRecoveryPointCopy(fs, recoveryRoot, manifest))
  ) {
    return null
  }
  return manifest
}

export async function pairedPublicProfiles(
  input: PublicRestoreInput,
  layout: AuthoritativeLayout
): Promise<boolean> {
  const { fs, verifiedBaseline: build, recoveryRoot } = input
  const proof = 'profileAdmission' in input ? input.profileAdmission : undefined
  const point = 'recoveryPoint' in input ? input.recoveryPoint : undefined
  if (
    !isRecord(proof) ||
    !isRecord(point) ||
    point.verified !== true ||
    build?.kind !== 'officialBaseline' ||
    build.verified !== true ||
    ('id' in build && build.id !== 'official') ||
    build.version !== PROFILE_READER.version ||
    ORCA_PROFILE_INDEX_SCHEMA_VERSION !== PROFILE_READER.index ||
    SCHEMA_VERSION !== PROFILE_READER.json ||
    PROFILE_STATE_DATABASE_SCHEMA_VERSION !== PROFILE_READER.sqlite ||
    proof.buildId !== build.version ||
    proof.packageSha256 !== build.sha256 ||
    typeof point.id !== 'string' ||
    !/^[a-z0-9-]+$/i.test(point.id) ||
    proof.snapshotId !== point.id ||
    proof.inventoryHash !== point.inventoryHash ||
    (proof.selection !== 'latest' && proof.selection !== 'snapshot') ||
    ('selection' in input && input.selection !== proof.selection) ||
    !isDeepStrictEqual(proof.profileIds, layout.profileIds) ||
    !Array.isArray(proof.identityDomains)
  ) {
    return false
  }
  const manifest = await verifiedProfileManifest(fs, recoveryRoot, {
    id: point.id,
    manifestPath: point.manifestPath,
    inventoryHash: point.inventoryHash
  })
  if (!manifest) {
    return false
  }
  const live = await collectInventory(input, fs)
  if (!live.ok) {
    return false
  }
  const entries = live.preflight.inventory
  const facts = await compatibilityFacts(layout, fs, entries)
  const selected = manifest.entries.filter(profileFile)
  const paths = new Set(selected.map((entry) => entry.relativePath))
  if (
    !selected.length ||
    selected.length !== paths.size ||
    facts.schemaVersion !== proof.schemaVersion ||
    ![0, SCHEMA_VERSION, PROFILE_STATE_DATABASE_SCHEMA_VERSION].includes(facts.schemaVersion) ||
    !isDeepStrictEqual(facts.identityDomains, proof.identityDomains) ||
    !isDeepStrictEqual(
      paths,
      new Set(entries.filter(profileFile).map((entry) => entry.relativePath))
    ) ||
    !(await completeProfiles(layout, fs, paths))
  ) {
    return false
  }
  return verifyLiveBusinessData(
    input,
    selected.map((entry) => ({
      ...entry,
      key: entryKey(entry),
      path: copyPath(recoveryRoot, manifest.id, entryKey(entry))
    }))
  )
}
