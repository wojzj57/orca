import { randomBytes } from 'node:crypto'
import { link, lstat, statfs, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { runProfileStateBackup } from '../../persistence/profile-state/backup/profile-state-backup-worker'
import { openProfileStateDatabaseReadOnly } from '../../persistence/profile-state/database/profile-state-database'
import { writeProfileStateDatabaseSnapshotAsync } from '../../persistence/profile-state/database/profile-state-database-snapshot'
import { readProfileStateDocuments } from '../../persistence/profile-state/documents/profile-state-document-reader'
import { validateProfileStateSnapshot } from '../../persistence/profile-state/documents/profile-state-documents'
import { PROFILE_STATE_DATABASE_FILE_NAME } from '../../../shared/orca-profiles/profile-state-storage-paths'
import Database from '../../sqlite/sync-database'
import { openBusinessCopy, stagedStore } from './business-sqlite'
import { databaseStore, type DatabaseStore } from './inventory-classification'
import { createLocalRecoveryFs, isMissing } from './local-recovery-fs'
import type { FreeSpace, RecoveryFs } from './types'

/** copyPath encodes entryKey. Decode only for schema selection, never as a filesystem path. */
function storeAt(path: string, profileId?: string): DatabaseStore | undefined {
  const file = basename(path)
  let relative = basename(dirname(path)) === 'agent-hooks' ? `agent-hooks/${file}` : file
  if (basename(dirname(path)) === 'evidence-staging') {
    relative = file.replace(/^(?:[0-9a-f-]{36}|[\w-]{16})\./, '').replace('+', '/')
  }
  if (basename(dirname(path)) === 'copies' && /^(?:[a-f0-9]{2})+$/.test(file)) {
    const key = Buffer.from(file, 'hex').toString('utf8')
    if (!key.startsWith('userData:0:')) {
      return undefined
    }
    relative = key.slice('userData:0:'.length)
    const owner = /^profiles\/([^/]+)\//.exec(relative)?.[1]
    if (owner !== profileId) {
      return undefined
    }
  }
  const store = databaseStore(relative)
  return store === PROFILE_STATE_DATABASE_FILE_NAME && !profileId ? undefined : store
}

// Even a UUID seal under a 180-character root leaves only 12 characters before SQLite's journal reserve.
function sqliteSibling(path: string): string {
  return join(dirname(path), `.${randomBytes(8).toString('base64url')}`)
}

async function regularFile(path: string): Promise<boolean> {
  const info = await lstat(path).catch((error: unknown) => {
    if (isMissing(error)) {
      return null
    }
    throw error
  })
  if (info && (!info.isFile() || info.isSymbolicLink())) {
    throw new Error('Invalid SQLite file')
  }
  return info !== null
}

/** Rebuild the transient WAL index on a private copy. SQLite silently ignores bad WAL tails. */
function foldWal(path: string, wal: Buffer): void {
  if (wal.length < 32 || ![0x377f0682, 0x377f0683].includes(wal.readUInt32BE(0))) {
    throw new Error('Invalid WAL header')
  }
  const size = wal.readUInt32BE(8)
  const frameSize = size + 24
  if (
    size < 512 ||
    size > 65536 ||
    (size & (size - 1)) !== 0 ||
    (wal.length - 32) % frameSize !== 0
  ) {
    throw new Error('Invalid WAL size')
  }
  const copy = new Database(path, { fileMustExist: true })
  try {
    const result = copy.prepare('PRAGMA wal_checkpoint(PASSIVE)').get()
    if (
      result?.busy !== 0 ||
      result.log !== result.checkpointed ||
      typeof result.log !== 'number' ||
      result.log < 0
    ) {
      throw new Error('WAL checkpoint failed')
    }
    const next = 32 + result.log * frameSize
    // Reused files can retain frames from a previous WAL generation with different salts.
    if (
      next < wal.length &&
      (result.log === 0 || wal.subarray(next + 8, next + 16).equals(wal.subarray(16, 24)))
    ) {
      throw new Error('WAL contains unreadable frames')
    }
  } finally {
    copy.close()
  }
}

export async function snapshotSqliteOffLoop(
  sourcePath: string,
  targetPath: string,
  profileId?: string
): Promise<void> {
  const store = storeAt(sourcePath, profileId)
  if (!store || resolve(sourcePath) === resolve(targetPath)) {
    throw new Error('Unsupported SQLite store or destination')
  }
  await mkdir(dirname(targetPath), { recursive: true })
  const staged = sqliteSibling(targetPath)
  let created = false
  try {
    if (!(await regularFile(sourcePath))) {
      throw new Error('Missing SQLite primary')
    }
    await writeFile(staged, await readFile(sourcePath), { flag: 'wx', mode: 0o600 })
    created = true
    await regularFile(`${sourcePath}-shm`)
    if (
      (await regularFile(`${sourcePath}-journal`)) &&
      (await readFile(`${sourcePath}-journal`)).length
    ) {
      throw new Error('Unresolved rollback journal')
    }
    if (await regularFile(`${sourcePath}-wal`)) {
      const wal = await readFile(`${sourcePath}-wal`)
      if (wal.length > 0) {
        await writeFile(`${staged}-wal`, wal, { flag: 'wx', mode: 0o600 })
        foldWal(staged, wal)
      }
    }
    // Appending a durable-write suffix to the hex copy key can exceed SQLite's path limit.
    const temporaryPath = sqliteSibling(targetPath)
    if (store === PROFILE_STATE_DATABASE_FILE_NAME) {
      if (!profileId) {
        throw new Error('Missing profile identity')
      }
      await runProfileStateBackup({ databasePath: staged, profileId, targetPath, temporaryPath })
    } else {
      const db = openBusinessCopy(staged, store)
      try {
        // The low-level snapshot writer does atomic native backup without any profile DDL.
        await writeProfileStateDatabaseSnapshotAsync(db, targetPath, {
          temporaryPath,
          validateStagedSnapshot: (file) => openBusinessCopy(file, store).close()
        })
      } finally {
        db.close()
      }
    }
  } catch {
    throw new Error('SQLite snapshot failed integrity or schema validation')
  } finally {
    if (created) {
      await Promise.all(
        ['', '-wal', '-shm', '-journal'].map((suffix) => rm(`${staged}${suffix}`, { force: true }))
      )
    }
  }
}

export async function verifySqliteOffLoop(
  path: string,
  expectedProfileId?: string
): Promise<boolean> {
  let alias: string | undefined
  try {
    if (!(await regularFile(path))) {
      return false
    }
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (await regularFile(`${path}${suffix}`)) {
        return false
      }
    }
    const store = /^\.orcab-[a-f0-9]{24}\.new\.tmp$/.test(basename(path))
      ? stagedStore(path)
      : storeAt(path, expectedProfileId)
    if (!store) {
      return false
    }
    // SQLite also reserves space for journal suffixes when opening a read-only file on Windows.
    if (process.platform === 'win32' && path.length > 210) {
      const short = sqliteSibling(path)
      await link(path, short)
      alias = short
    }
    if (store !== PROFILE_STATE_DATABASE_FILE_NAME) {
      openBusinessCopy(alias ?? path, store).close()
      return true
    }
    if (!expectedProfileId) {
      return false
    }
    const { db } = openProfileStateDatabaseReadOnly(alias ?? path, expectedProfileId)
    try {
      validateProfileStateSnapshot(db)
      return db.pragma('integrity_check', { simple: true }) === 'ok'
    } finally {
      db.close()
    }
  } catch {
    return false
  } finally {
    if (alias) {
      await rm(alias, { force: true })
    }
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

/** The product reader checks hashes and covers both normalized rows and document storage. */
export async function readAutomationRunPayloadsOffLoop(
  path: string,
  profileId: string
): Promise<{ payloads: readonly string[]; unreadable?: string }> {
  try {
    const { db } = openProfileStateDatabaseReadOnly(path, profileId)
    try {
      const runs = readProfileStateDocuments(db, { representation: 'parsed' }).find(
        (doc) => doc.domain === 'automationRuns'
      )?.value
      if (runs == null) {
        return { payloads: [] }
      }
      if (!Array.isArray(runs)) {
        throw new Error('Invalid automation history')
      }
      return { payloads: runs.map((run) => JSON.stringify(run)) }
    } finally {
      db.close()
    }
  } catch {
    return { payloads: [], unreadable: 'Unreadable profile automation history' }
  }
}

/** Real Node adapter: the installer injects this instead of reimplementing file operations. */
export function createRecoveryAdapter(): { fs: RecoveryFs; freeSpace: FreeSpace } {
  return {
    fs: withSqliteAdapters(createLocalRecoveryFs()),
    freeSpace: {
      async availableBytes(root: string) {
        const stats = await statfs(root)
        return stats.bavail * stats.bsize
      }
    }
  }
}
