import { join } from 'node:path'
import { isRecord } from './json-record'
import type { RecoveryFs } from './types'

export const PROFILE_INDEX_FILE = 'orca-profile-index.json'
export const PROFILE_STATE_DATABASE = 'profile-state.db'
export const LEGACY_DATA_FILE = 'orca-data.json'

/** Product-owned roots, resolved from the authoritative profile index rather than sample ids. */
export type AuthoritativeLayout = {
  userDataPath: string
  recoveryRoot: string
  orcaHome: string
  profileIds: readonly string[]
  indexFound: boolean
  errors: readonly string[]
}

function idsFrom(index: Record<string, unknown>, errors: string[]): string[] {
  const profiles = index.profiles
  if (!Array.isArray(profiles)) {
    errors.push('profile index has no profiles array')
    return []
  }
  const ids: string[] = []
  for (const profile of profiles) {
    if (
      isRecord(profile) &&
      typeof profile.id === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(profile.id)
    ) {
      ids.push(profile.id)
    } else {
      errors.push('profile index contains a profile without an id')
    }
  }
  return ids
}

async function readIndex(fs: RecoveryFs, path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function readAuthoritativeLayout(input: {
  userDataPath: string
  recoveryRoot: string
  orcaHome: string
  fs: RecoveryFs
}): Promise<AuthoritativeLayout> {
  const errors: string[] = []
  const ids = new Set<string>()
  const indexPath = join(input.userDataPath, PROFILE_INDEX_FILE)
  const index =
    (await readIndex(input.fs, indexPath)) ?? (await readIndex(input.fs, `${indexPath}.bak`))
  if (!index && (await input.fs.lstat(indexPath))) {
    errors.push('unreadable profile index')
  }
  if (index) {
    for (const id of idsFrom(index, errors)) {
      ids.add(id)
    }
  }
  try {
    for (const name of await input.fs.readdir(join(input.userDataPath, 'profiles'))) {
      if (!name.startsWith('.') && !name.includes('/')) {
        ids.add(name)
      }
    }
  } catch {
    errors.push('unreadable profile directory')
  }
  return {
    userDataPath: input.userDataPath,
    recoveryRoot: input.recoveryRoot,
    orcaHome: input.orcaHome,
    profileIds: [...ids].sort(),
    indexFound: index !== null,
    errors
  }
}

export function profileStateDatabase(layout: AuthoritativeLayout, profileId: string): string {
  return join(layout.userDataPath, 'profiles', profileId, PROFILE_STATE_DATABASE)
}

export function profileDataFile(layout: AuthoritativeLayout, profileId: string): string {
  return join(layout.userDataPath, 'profiles', profileId, LEGACY_DATA_FILE)
}
