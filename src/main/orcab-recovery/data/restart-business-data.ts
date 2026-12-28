import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { PROFILE_STATE_DATABASE_FILE_NAME } from '../../../shared/orca-profiles/profile-state-storage-paths'
import { readProfileStateParsedSnapshot } from '../../persistence/profile-state/documents/profile-state-documents'
import Database from '../../sqlite/sync-database'
import type { SqliteRow } from '../../sqlite/sqlite-statement'
import { collectInventory, entrySourcePath } from './inventory'
import { databaseStore, type DatabaseStore } from './inventory-classification'
import { isRecord, sha256 } from './local-recovery-fs'
import { entryKey, serialize } from './recovery-manifest'
import type { SealCopyEntry } from './sealing'
import type { DataLayoutInput, InventoryEntry, RecoveryFs } from './types'

export type VerifiedBusinessCopy = SealCopyEntry & { path: string }

const ACTIVITY_CLOCKS = new Set(['lastOpenedAt', 'lastSeenAt', 'lastActiveAt', 'updatedAt'])
const SQL_CLOCKS = new Set(['last_opened_at', 'last_seen_at', 'last_activity_at', 'updated_at'])

function readJson(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

export async function validateBusinessDocuments(
  fs: RecoveryFs,
  copies: readonly VerifiedBusinessCopy[]
): Promise<void> {
  for (const copy of copies) {
    if (
      copy.kind !== 'attachment' &&
      !copy.key.startsWith('extra:') &&
      copy.key.endsWith('.json')
    ) {
      const bytes = await fs.readFile(copy.path)
      if (sha256(bytes) !== copy.sha256) {
        throw new Error('Business document changed during capture')
      }
      readJson(bytes)
    }
  }
}

/** A startup can add fields and advance activity clocks. Every retained value still has to exist. */
function retains(expected: unknown, actual: unknown): boolean {
  if (expected === actual) {
    return true
  }
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.every((value, index) => retains(value, actual[index]))
  }
  if (!isRecord(expected) || !isRecord(actual)) {
    return false
  }
  return Object.entries(expected).every(
    ([key, value]) =>
      Object.hasOwn(actual, key) &&
      ((ACTIVITY_CLOCKS.has(key) && typeof value === 'number' && typeof actual[key] === 'number') ||
        retains(value, actual[key]))
  )
}

function stableDocument(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableDocument)
  }
  if (!isRecord(value)) {
    return value
  }
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => {
        const field = value[key]
        return [
          key,
          ACTIVITY_CLOCKS.has(key) && typeof field === 'number' ? 0 : stableDocument(field)
        ]
      })
  )
}

function sqlValue(column: string, value: SqliteRow[string]): unknown {
  if (value instanceof Uint8Array) {
    return ['blob', sha256(value)]
  }
  if (typeof value === 'bigint') {
    return ['integer', value.toString()]
  }
  if (
    typeof value === 'string' &&
    (column === 'record_json' || column === 'payload_json' || column === 'row_json')
  ) {
    return ['json', stableDocument(JSON.parse(value))]
  }
  return value
}

function identifier(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error('Unrecognized database identifier')
  }
  return `"${name}"`
}

/** Compare logical records independent of page layout, index maintenance and physical row order. */
function retainsTable(source: Database, target: Database, table: string): boolean {
  const columns = source
    .prepare('SELECT name, pk FROM pragma_table_info(?) ORDER BY cid')
    .all(table)
    .filter((column) => column.pk !== 0 || !SQL_CLOCKS.has(String(column.name)))
    .map((column) => identifier(String(column.name)))
  if (columns.length === 0) {
    return false
  }
  const query = `SELECT ${columns.map((name) => `t.${name}`).join(', ')} FROM ${identifier(table)} AS t`
  const remaining = new Map<string, number>()
  for (const db of [source, target]) {
    const rows = db.prepare(query)
    rows.setReadBigInts(true)
    for (const row of rows.iterate()) {
      const hash = sha256(
        serialize(Object.entries(row).map(([name, value]) => sqlValue(name, value)))
      )
      const count = remaining.get(hash) ?? 0
      if (db === source) {
        remaining.set(hash, count + 1)
      } else if (count === 1) {
        remaining.delete(hash)
      } else if (count > 1) {
        remaining.set(hash, count - 1)
      }
    }
  }
  return remaining.size === 0
}

function retainsDatabase(source: Database, target: Database, store: DatabaseStore): boolean {
  if (store === PROFILE_STATE_DATABASE_FILE_NAME) {
    return retains(
      readProfileStateParsedSnapshot(source).state,
      readProfileStateParsedSnapshot(target).state
    )
  }
  const tables = source
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'")
    .all()
  return (
    tables.length > 0 &&
    tables.every(({ name }) => typeof name === 'string' && retainsTable(source, target, name))
  )
}

async function checkDatabase(
  input: DataLayoutInput & { fs: RecoveryFs },
  copy: VerifiedBusinessCopy,
  live: InventoryEntry
): Promise<boolean> {
  const { fs } = input
  const store = databaseStore(live.relativePath)
  if (!store || !fs.snapshotSqlite || !fs.verifySqlite) {
    return false
  }
  const directory = join(input.recoveryRoot, 'evidence-staging')
  const info = await fs.lstat(directory)
  if (info && (!info.isDirectory() || info.isSymbolicLink())) {
    return false
  }
  const staged: string[] = []
  const opened: Database[] = []
  try {
    // Both paths can exceed the Windows SQLite path limit. Open only short, self-contained copies.
    for (const path of [copy.path, entrySourcePath(input, live)]) {
      const file = join(directory, `${randomUUID()}.${store.replace('/', '+')}`)
      staged.push(file)
      await fs.snapshotSqlite(path, file, live.profileId)
      if (!(await fs.verifySqlite(file, live.profileId))) {
        return false
      }
      opened.push(new Database(file, { readonly: true, fileMustExist: true }))
    }
    return retainsDatabase(opened[0], opened[1], store)
  } finally {
    for (const db of opened) {
      db.close()
    }
    await Promise.all(staged.map((path) => fs.remove(path)))
  }
}

export async function verifyLiveBusinessData(
  input: DataLayoutInput & { fs: RecoveryFs },
  copies: readonly VerifiedBusinessCopy[]
): Promise<boolean> {
  const current = await collectInventory(input, input.fs)
  if (!current.ok) {
    return false
  }
  const entries = new Map(current.preflight.inventory.map((entry) => [entryKey(entry), entry]))
  if (entries.size !== current.preflight.inventory.length) {
    return false
  }
  for (const copy of copies) {
    const live = entries.get(copy.key)
    if (!live || live.kind !== copy.kind || live.profileId !== copy.profileId) {
      return false
    }
    if (copy.kind === 'sqlite-primary') {
      if (!(await checkDatabase(input, copy, live))) {
        return false
      }
    } else if (live.sha256 !== copy.sha256) {
      if (
        copy.kind === 'attachment' ||
        live.root === 'extra' ||
        !live.relativePath.endsWith('.json')
      ) {
        return false
      }
      const prior = await input.fs.readFile(copy.path)
      const actual = await input.fs.readFile(entrySourcePath(input, live))
      if (
        sha256(prior) !== copy.sha256 ||
        sha256(actual) !== live.sha256 ||
        !retains(readJson(prior), readJson(actual))
      ) {
        return false
      }
    }
  }
  return true
}
