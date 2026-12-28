import { join } from 'node:path'
import {
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  ORCA_PROFILE_INDEX_SCHEMA_VERSION
} from '../../../shared/orca-profiles/orca-profiles'
import { SCHEMA_VERSION } from '../../../shared/orca-profiles/constants'
import { normalizeProfileIndex } from '../../orca-profiles/profile-index-schema'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from '../../persistence/profile-state/database/profile-state-database-schema'
import { openProfileStateDatabaseReadOnly } from '../../persistence/profile-state/database/profile-state-database'
import { profileStateJsonMatchesAcceptance } from '../../persistence/profile-state/documents/profile-state-documents'
import {
  PROFILE_INDEX_FILE,
  PROFILE_STATE_DATABASE,
  LEGACY_DATA_FILE,
  profileStateDatabase,
  type AuthoritativeLayout
} from './authoritative-layout'
import { isRecord, sha256 } from './local-recovery-fs'
import { withReplayCopy } from './replay-evidence'
import type { InventoryEntry, RecoveryFs } from './types'

// Zero is the bridge's existing unversioned JSON tag. An explicit zero is not a supported version.
function jsonSchema(state: Record<string, unknown>): number {
  if (state.schemaVersion === SCHEMA_VERSION) {
    return SCHEMA_VERSION
  }
  if (
    !Object.hasOwn(state, 'schemaVersion') &&
    (isRecord(state.settings) ||
      Array.isArray(state.repos) ||
      Array.isArray(state.automations) ||
      Array.isArray(state.automationRuns))
  ) {
    return 0
  }
  throw new Error('Unsupported profile data schema.')
}

function checkIdentity(owners: Map<string, string>, id: string, state: Record<string, unknown>) {
  if (state.profileId !== undefined && state.profileId !== id) {
    throw new Error('Profile identity does not match its directory.')
  }
  for (const key of ['accountId', 'userId', 'cloudProfileId']) {
    const value = state[key]
    if (value === undefined || value === null) {
      continue
    }
    const field = `${id}:${key}`
    if (typeof value !== 'string' || !value || (owners.has(field) && owners.get(field) !== value)) {
      throw new Error('Conflicting profile identity.')
    }
    owners.set(field, value)
  }
}

/** Called after the replay scan has validated SQLite schema and profile ownership on isolated copies. */
export async function compatibilityFacts(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  entries: readonly InventoryEntry[]
) {
  const owners = new Map<string, string>()
  const identityDomains: string[] = []
  const schemas = new Set<number>()
  const databases = new Set<string>()
  const documents = new Map<string, { version: number; raw: string }>()
  const features = new Set<string>()
  let newestRecordAt = 0
  let active: string | undefined
  let rootSchema: number | undefined
  for (const entry of entries) {
    newestRecordAt = Math.max(newestRecordAt, entry.mtimeMs)
    if (entry.kind === 'sqlite-primary') {
      features.add('sqlite')
      if (
        entry.root === 'userData' &&
        entry.profileId &&
        entry.relativePath === `profiles/${entry.profileId}/${PROFILE_STATE_DATABASE}`
      ) {
        databases.add(entry.profileId)
      }
    }
    const path = entry.relativePath
    if (
      entry.root !== 'userData' ||
      (path !== PROFILE_INDEX_FILE &&
        path !== LEGACY_DATA_FILE &&
        !/^profiles\/[^/]+\/orca-data\.json$/.test(path))
    ) {
      continue
    }
    const raw = Buffer.from(await fs.readFile(join(layout.userDataPath, path))).toString('utf8')
    const state: unknown = JSON.parse(raw)
    if (!isRecord(state)) {
      throw new Error('Unreadable profile state.')
    }
    let profiles: unknown
    if (path === PROFILE_INDEX_FILE) {
      const index = normalizeProfileIndex(state)
      if (
        !index ||
        state.schemaVersion !== ORCA_PROFILE_INDEX_SCHEMA_VERSION ||
        !Array.isArray(state.profiles) ||
        index.profiles.length !== state.profiles.length ||
        index.activeProfileId !== state.activeProfileId ||
        new Set(index.profiles.map((p) => p.id.toLowerCase())).size !== state.profiles.length ||
        layout.profileIds.some((id) => !index.profiles.some((p) => p.id === id))
      ) {
        throw new Error('Unsupported or inconsistent profile index.')
      }
      active = index.activeProfileId
      checkIdentity(owners, active, state)
      profiles = state.profiles.map((profile) => {
        checkIdentity(owners, profile.id, profile)
        const identity = [profile.id, profile.accountId, profile.userId]
        if (profile.cloud) {
          checkIdentity(owners, profile.id, profile.cloud)
          identity.push(
            profile.cloud.cloudProfileId,
            profile.cloud.userId,
            profile.cloud.activeOrgId
          )
        }
        return identity
      })
    } else {
      const id = path === LEGACY_DATA_FILE ? DEFAULT_LOCAL_ORCA_PROFILE_ID : path.split('/')[1]
      checkIdentity(owners, id, state)
      const version = jsonSchema(state)
      if (path === LEGACY_DATA_FILE) {
        rootSchema = version
      } else {
        documents.set(id, { version, raw })
      }
    }
    identityDomains.push(
      sha256(Buffer.from(JSON.stringify([path, state.accountId, state.userId, profiles])))
    )
  }
  if (
    layout.indexFound !== (active !== undefined) ||
    (!active && layout.profileIds.some((id) => id !== DEFAULT_LOCAL_ORCA_PROFILE_ID))
  ) {
    throw new Error('Missing primary profile index.')
  }
  // Only the default local profile can import the root JSON, and only without prior authority.
  const ids = new Set(layout.profileIds)
  if (!active && rootSchema !== undefined) {
    ids.add(DEFAULT_LOCAL_ORCA_PROFILE_ID)
  }
  for (const id of ids) {
    const document = documents.get(id)
    if (!databases.has(id)) {
      const names = await fs.readdir(join(layout.userDataPath, 'profiles', id))
      if (
        names.some(
          (name) =>
            name === 'profile-state.db.authority' ||
            /^profile-state\.db\.backup\..+\.db$/.test(name) ||
            /^orca-data\.json\.sqlite-export\.\d+\.json$/.test(name)
        )
      ) {
        throw new Error('Profile state database is missing but retained SQLite authority exists.')
      }
      const version =
        document?.version ??
        (id === DEFAULT_LOCAL_ORCA_PROFILE_ID && (!active || active === id)
          ? rootSchema
          : undefined)
      if (version !== undefined) {
        schemas.add(version)
      } else if (active === id) {
        throw new Error('No authoritative state for the active profile.')
      }
      continue
    }
    if (document) {
      const accepted = await withReplayCopy(
        layout,
        fs,
        profileStateDatabase(layout, id),
        PROFILE_STATE_DATABASE,
        id,
        (path) => {
          const { db } = openProfileStateDatabaseReadOnly(path, id)
          try {
            return profileStateJsonMatchesAcceptance(db, document.raw)
          } finally {
            db.close()
          }
        }
      )
      if (!accepted) {
        throw new Error('Profile JSON does not match SQLite acceptance.')
      }
    }
    schemas.add(PROFILE_STATE_DATABASE_SCHEMA_VERSION)
  }
  if (!entries.length) {
    schemas.add(0)
  }
  if (schemas.size !== 1) {
    throw new Error('Missing or conflicting profile data formats.')
  }
  return {
    profileIds: layout.profileIds,
    identityDomains,
    featureSet: [...features],
    newestRecordAt,
    schemaVersion: [...schemas][0]
  }
}
