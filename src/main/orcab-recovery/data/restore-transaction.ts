import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import { entryKey, copyPath, serialize, type RecoveryManifest } from './recovery-manifest'
import type { RecoveryFs, RestoreInput } from './types'

export const RESTORE_TRANSACTION_LAYOUT = 'orcab-restore-transaction-v1'

export type RestoreTransaction = {
  layout: typeof RESTORE_TRANSACTION_LAYOUT
  recoveryPointId: string
  sealId: string
  targetBuildId: string
  inventoryHash: string
  phase: 'sealed' | 'writing' | 'committed'
  completed: readonly string[]
  total: number
}

export function restoreTransactionPath(recoveryRoot: string, recoveryPointId: string): string {
  return `${recoveryRoot}/restore-transactions/${recoveryPointId}.json`
}

export function restoreTargets(manifest: RecoveryManifest): RecoveryManifest['entries'] {
  return manifest.entries.filter(
    (entry) =>
      entry.kind !== 'sqlite-wal' && entry.kind !== 'sqlite-shm' && entry.kind !== 'sqlite-journal'
  )
}

export function transactionFor(
  input: RestoreInput,
  manifest: RecoveryManifest,
  sealId: string
): RestoreTransaction {
  return {
    layout: RESTORE_TRANSACTION_LAYOUT,
    recoveryPointId: manifest.id,
    sealId,
    targetBuildId: input.target.buildId,
    inventoryHash: manifest.inventoryHash,
    phase: 'sealed',
    completed: [],
    total: restoreTargets(manifest).length
  }
}

export async function readTransaction(
  fs: RecoveryFs,
  path: string
): Promise<RestoreTransaction | null> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    if (
      !isRecord(parsed) ||
      !('layout' in parsed) ||
      parsed.layout !== RESTORE_TRANSACTION_LAYOUT ||
      !('phase' in parsed) ||
      !['sealed', 'writing', 'committed'].includes(String(parsed.phase)) ||
      !('completed' in parsed) ||
      !Array.isArray(parsed.completed) ||
      !('recoveryPointId' in parsed) ||
      typeof parsed.recoveryPointId !== 'string' ||
      !('sealId' in parsed) ||
      typeof parsed.sealId !== 'string' ||
      !('inventoryHash' in parsed) ||
      typeof parsed.inventoryHash !== 'string' ||
      !('total' in parsed) ||
      typeof parsed.total !== 'number'
    ) {
      return null
    }
    return readTransactionRecord(parsed)
  } catch {
    return null
  }
}

function readTransactionRecord(value: Record<string, unknown>): RestoreTransaction {
  return {
    layout: RESTORE_TRANSACTION_LAYOUT,
    recoveryPointId: typeof value.recoveryPointId === 'string' ? value.recoveryPointId : '',
    sealId: typeof value.sealId === 'string' ? value.sealId : '',
    targetBuildId: typeof value.targetBuildId === 'string' ? value.targetBuildId : '',
    inventoryHash: typeof value.inventoryHash === 'string' ? value.inventoryHash : '',
    phase:
      value.phase === 'committed' ? 'committed' : value.phase === 'writing' ? 'writing' : 'sealed',
    completed: Array.isArray(value.completed)
      ? value.completed.filter((key): key is string => typeof key === 'string')
      : [],
    total: typeof value.total === 'number' ? value.total : 0
  }
}

export async function writeRestoreEntry(
  input: RestoreInput,
  manifest: RecoveryManifest,
  entry: RecoveryManifest['entries'][number],
  transaction: RestoreTransaction,
  path: string
): Promise<string | null> {
  const source = copyPath(input.recoveryRoot, manifest.id, entryKey(entry))
  const target = entrySourcePathFor(input, entry)
  try {
    const bytes = await input.fs.readFile(source)
    if (entry.kind === 'sqlite-primary') {
      if (!input.fs.snapshotSqlite || !input.fs.verifySqlite) {
        return 'SQLite adapters are unavailable'
      }
      for (const suffix of ['-wal', '-shm', '-journal']) {
        await input.fs.remove(`${target}${suffix}`)
      }
      await input.fs.snapshotSqlite(source, target, entry.profileId)
      if (!(await input.fs.verifySqlite(target, entry.profileId))) {
        return `Restored SQLite copy failed verification: ${entry.relativePath}`
      }
    } else {
      const info = await input.fs.lstat(target)
      if (info !== null) {
        if (!info.isFile() || info.isSymbolicLink()) {
          return `Restore destination is not a regular file: ${entry.relativePath}`
        }
        const existing = await input.fs.readFile(target)
        if (sha256(existing) !== entry.sha256) {
          return `Restore destination changed: ${entry.relativePath}`
        }
      } else {
        await input.fs.writeNew(target, bytes)
      }
    }
  } catch (error) {
    return String(error)
  }
  const completed = [...transaction.completed, entryKey(entry)].sort()
  const next: RestoreTransaction = {
    ...transaction,
    phase: 'writing',
    completed
  }
  try {
    await input.fs.replace(path, serialize(next))
  } catch (error) {
    return `restore progress could not be persisted: ${String(error)}`
  }
  return null
}

export async function commitTransaction(
  fs: RecoveryFs,
  path: string,
  transaction: RestoreTransaction
): Promise<void> {
  await fs.replace(path, serialize({ ...transaction, phase: 'committed' }))
}

function entrySourcePathFor(
  input: RestoreInput,
  entry: RecoveryManifest['entries'][number]
): string {
  const root =
    entry.root === 'orcaHome'
      ? input.orcaHome
      : entry.root === 'extra'
        ? (input.extraRoots?.[entry.rootIndex] ?? '')
        : input.userDataPath
  if (!root) {
    throw new Error('Recovery entry references an unknown root')
  }
  return `${root}/${entry.relativePath}`
}
