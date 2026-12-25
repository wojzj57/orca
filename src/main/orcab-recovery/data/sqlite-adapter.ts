import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { runProfileStateBackup } from '../../persistence/profile-state/backup/profile-state-backup-worker'
import { openProfileStateDatabaseReadOnly } from '../../persistence/profile-state/database/profile-state-database'
import { validateProfileStateSnapshot } from '../../persistence/profile-state/documents/profile-state-documents'
import { PROFILE_STATE_META_PROFILE_ID } from '../../persistence/profile-state/database/profile-state-database-schema'
import { isRecord, isMissing } from './local-recovery-fs'
import { hashProfileStatePayload } from '../../persistence/profile-state/documents/profile-state-document-validation'
import type { RecoveryFs } from './types'

/** Snapshot via the product's dedicated backup worker thread, off the Electron main / orcad loop. */
export async function snapshotSqliteOffLoop(
  sourcePath: string,
  targetPath: string,
  profileId?: string
): Promise<void> {
  const expectedProfileId = profileId ?? profileIdFromPath(sourcePath)
  await mkdir(dirname(targetPath), { recursive: true })
  const staged = `${targetPath}.${process.pid}.${Math.random().toString(16).slice(2)}.staged.db`
  try {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const bytes = await readFile(`${sourcePath}${suffix}`).catch((error: unknown) => {
        if (isMissing(error)) {
          return null
        }
        throw error
      })
      if (bytes !== null) {
        await writeFile(`${staged}${suffix}`, bytes, { flag: 'wx', mode: 0o600 })
      }
    }
    await runProfileStateBackup({
      databasePath: staged,
      profileId: expectedProfileId,
      targetPath
    })
  } finally {
    await Promise.all(
      ['', '-wal', '-shm', '-journal'].map((suffix) =>
        rm(`${staged}${suffix}`, { force: true }).catch(() => {})
      )
    )
  }
}

export async function verifySqliteOffLoop(
  path: string,
  expectedProfileId?: string
): Promise<boolean> {
  const profileId = expectedProfileId ?? profileIdFromPath(path)
  const opened = openProfileStateDatabaseReadOnly(path, profileId)
  try {
    const row = opened.db.prepare('PRAGMA integrity_check').get()
    if (!isRecord(row) || row.integrity_check !== 'ok') {
      return false
    }
    validateProfileStateSnapshot(opened.db)
    if (expectedProfileId !== undefined) {
      const identity = opened.db
        .prepare('SELECT value FROM profile_state_meta WHERE key = ?')
        .get(PROFILE_STATE_META_PROFILE_ID)
      if (!isRecord(identity) || identity.value !== expectedProfileId) {
        return false
      }
    }
    return true
  } finally {
    opened.db.close()
  }
}

export function withSqliteAdapters(fs: RecoveryFs): RecoveryFs {
  return {
    ...fs,
    snapshotSqlite: snapshotSqliteOffLoop,
    verifySqlite: verifySqliteOffLoop,
    readAutomationRunPayloads: readAutomationRunPayloadsOffLoop
  }
}

function profileIdFromPath(path: string): string {
  const segments = path.split(/[\\/]/)
  const index = segments.lastIndexOf('profiles')
  return index !== -1 && index + 1 < segments.length - 1 ? segments[index + 1] : 'orcab-recovery'
}

/** Read-only query against the verified self-contained copy, using the authoritative schema. */
export async function readAutomationRunPayloadsOffLoop(
  path: string,
  profileId: string
): Promise<{ payloads: readonly string[]; unreadable?: string }> {
  const { PROFILE_STATE_AUTOMATION_RUNS_TABLE } =
    await import('../../persistence/profile-state/automation-runs/profile-state-automation-runs-model')
  let opened: ReturnType<typeof openProfileStateDatabaseReadOnly>['db']
  try {
    opened = openProfileStateDatabaseReadOnly(path, profileId).db
  } catch (error) {
    return { payloads: [], unreadable: `profile-state copy could not be opened: ${String(error)}` }
  }
  try {
    const meta = opened
      .prepare('SELECT value FROM profile_state_meta WHERE key = ?')
      .get(PROFILE_STATE_META_PROFILE_ID)
    if (!isRecord(meta) || meta.value !== profileId) {
      return { payloads: [], unreadable: 'profile-state copy identity does not match the profile' }
    }
    const columns = opened.pragma(`table_info(${PROFILE_STATE_AUTOMATION_RUNS_TABLE})`)
    if (!Array.isArray(columns)) {
      return { payloads: [], unreadable: 'automation runs table metadata is unreadable' }
    }
    const names = new Set(
      columns
        .filter((row): row is Record<string, unknown> => isRecord(row))
        .map((row) => (typeof row.name === 'string' ? row.name : ''))
    )
    if (!names.has('run_id') || !names.has('payload') || !names.has('content_hash')) {
      return { payloads: [], unreadable: 'automation runs table lacks authoritative columns' }
    }
    const rows = opened
      .prepare(
        `SELECT run_id, payload, content_hash FROM ${PROFILE_STATE_AUTOMATION_RUNS_TABLE} ORDER BY ordinal`
      )
      .all()
    const payloads: string[] = []
    for (const row of rows) {
      if (
        !isRecord(row) ||
        typeof row.payload !== 'string' ||
        typeof row.content_hash !== 'string'
      ) {
        return { payloads: [], unreadable: 'automation runs row has unreadable payload' }
      }
      if (hashProfileStatePayload(row.payload) !== row.content_hash) {
        return { payloads: [], unreadable: 'automation runs payload hash mismatch' }
      }
      payloads.push(row.payload)
    }
    return { payloads }
  } catch (error) {
    return { payloads: [], unreadable: `automation runs query failed: ${String(error)}` }
  } finally {
    opened.close()
  }
}
