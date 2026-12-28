import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { onceDueAt } from '../../../shared/automation-once'
import { openProfileStateDatabaseReadOnly } from '../../persistence/profile-state/database/profile-state-database'
import { readProfileStateParsedSnapshot } from '../../persistence/profile-state/documents/profile-state-documents'
import {
  LEGACY_DATA_FILE,
  PROFILE_STATE_DATABASE,
  profileDataFile,
  profileStateDatabase,
  type AuthoritativeLayout
} from './authoritative-layout'
import { isRecord } from './json-record'
import { pendingStarts } from './automation-start-replay'
import type { RecoveryFs } from './types'

export async function checkDirectory(path: string, fs: RecoveryFs): Promise<void> {
  const info = await fs.lstat(path)
  if (info && (!info.isDirectory() || info.isSymbolicLink())) {
    throw new Error('Invalid replay directory')
  }
}

export async function profileDirectory(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  id: string
): Promise<string> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id)) {
    throw new Error('Invalid profile id')
  }
  const profiles = join(layout.userDataPath, 'profiles')
  await checkDirectory(profiles, fs)
  const directory = join(profiles, id)
  await checkDirectory(directory, fs)
  return directory
}

export async function withReplayCopy<T>(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  source: string,
  name: string,
  profileId: string | undefined,
  read: (path: string) => Promise<T> | T
): Promise<T> {
  if (!fs.snapshotSqlite || !fs.verifySqlite) {
    throw new Error('SQLite adapters unavailable')
  }
  const info = await fs.lstat(source)
  if (!info?.isFile() || info.isSymbolicLink()) {
    throw new Error('Invalid replay source')
  }
  await checkDirectory(layout.recoveryRoot, fs)
  const directory = join(layout.recoveryRoot, 'evidence-staging')
  await checkDirectory(directory, fs)
  const staged = join(
    directory,
    `${randomBytes(12).toString('base64url')}.${name.replace('/', '+')}`
  )
  try {
    await fs.snapshotSqlite(source, staged, profileId)
    if (!(await fs.verifySqlite(staged, profileId))) {
      throw new Error('Unverified replay copy')
    }
    return await read(staged)
  } finally {
    await fs.remove(staged)
  }
}

export async function sqliteState(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  id: string,
  historyOnly = false
): Promise<Record<string, unknown>> {
  const source = profileStateDatabase(layout, id)
  return withReplayCopy(layout, fs, source, PROFILE_STATE_DATABASE, id, async (path) => {
    if (historyOnly) {
      const rows = await fs.readAutomationRunPayloads?.(path, id)
      if (!rows || rows.unreadable) {
        throw new Error('Unreadable automation history')
      }
      const automationRuns = rows.payloads.map((payload): unknown => JSON.parse(payload))
      if (!automationRuns.some((row) => isRecord(row) && row.retryableStartFailure !== undefined)) {
        return { automationRuns }
      }
    }
    const { db } = openProfileStateDatabaseReadOnly(path, id)
    try {
      return readProfileStateParsedSnapshot(db).state
    } finally {
      db.close()
    }
  })
}

export async function readProfileJson(fs: RecoveryFs, path: string) {
  const info = await fs.lstat(path)
  if (!info) {
    return undefined
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error('Invalid profile document')
  }
  const value: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
  if (!isRecord(value)) {
    throw new Error('Invalid profile document')
  }
  return value
}

function due(state: Record<string, unknown> | undefined, now: number): boolean {
  if (!state || !Object.hasOwn(state, 'automations')) {
    return false
  }
  if (!Array.isArray(state.automations)) {
    throw new Error('Missing schedule evidence')
  }
  return state.automations.some((item: unknown) => {
    if (!isRecord(item) || typeof item.enabled !== 'boolean') {
      throw new Error('Invalid schedule')
    }
    if (!item.enabled) {
      return false
    }
    let next = item.nextRunAt
    if (item.once !== undefined) {
      if (
        !isRecord(item.once) ||
        typeof item.createdAt !== 'number' ||
        (item.once.by !== undefined && typeof item.once.by !== 'number')
      ) {
        throw new Error('Invalid wait')
      }
      next = onceDueAt({ once: { by: item.once.by }, createdAt: item.createdAt })
    }
    if (typeof next !== 'number' || !Number.isSafeInteger(next)) {
      throw new Error('Invalid schedule deadline')
    }
    return next <= now
  })
}

/** Never join a retained migration source's failed runs to a different (or newer) definition. */
export async function* automationProfiles(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  purpose: 'history' | 'schedules'
) {
  await checkDirectory(layout.userDataPath, fs)
  let fallback = !layout.profileIds.length
  for (const id of layout.profileIds) {
    await profileDirectory(layout, fs, id)
    const database = await fs.lstat(profileStateDatabase(layout, id))
    const legacy =
      !database || purpose === 'schedules'
        ? await readProfileJson(fs, profileDataFile(layout, id))
        : undefined
    if (legacy) {
      yield { state: legacy, history: !database, retries: !database }
    }
    if (database) {
      yield {
        state: await sqliteState(layout, fs, id, purpose === 'history'),
        history: true,
        retries: true
      }
    } else if (!legacy) {
      fallback = true
    }
  }
  const root = await readProfileJson(fs, join(layout.userDataPath, LEGACY_DATA_FILE))
  if (root) {
    yield { state: root, history: true, retries: fallback }
  }
}

export async function hasDueSchedules(layout: AuthoritativeLayout, fs: RecoveryFs, now: number) {
  if (!Number.isSafeInteger(now)) {
    throw new Error('Missing offline time')
  }
  for await (const { state, retries } of automationProfiles(layout, fs, 'schedules')) {
    if (due(state, now) || (retries && pendingStarts(state, now).includes('retry'))) {
      return true
    }
  }
  return false
}
