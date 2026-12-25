import { sha256 } from './local-recovery-fs'
import { collectInventory, entrySourcePath, inventoryHash, refused } from './inventory'
import {
  copyPath,
  entryKey,
  manifestPath,
  progressPath,
  readManifest,
  readProgress,
  serialize,
  toRecoveryPoint,
  verifyRecoveryPointCopy,
  type RecoveryManifest,
  type RecoveryProgress
} from './recovery-manifest'
import {
  RECOVERY_POINT_LAYOUT,
  type RecoveryFs,
  type RecoveryPointInput,
  type RecoveryPointOk,
  type Result
} from './types'
import { clockOf } from './recovery-operations'

export async function createAndVerifyRecoveryPoint(
  input: RecoveryPointInput
): Promise<Result<RecoveryPointOk>> {
  const now = clockOf(input)
  const id = input.recoveryPointId ?? now.randomId()
  const inventory = await collectInventory(input, input.fs)
  if (!inventory.ok) {
    return inventory
  }
  const hash = inventory.preflight.inventoryHash
  const manifestFile = manifestPath(input.recoveryRoot, id)
  const progressFile = progressPath(input.recoveryRoot, id)
  const entries = inventory.preflight.inventory
  const manifest: RecoveryManifest = {
    layout: RECOVERY_POINT_LAYOUT,
    id,
    createdAt: now.now(),
    inventoryHash: hash,
    totalBytes: inventory.preflight.totalBytes,
    entries,
    roots: ['userData', 'orcaHome', ...(input.extraRoots ?? []).map((_, index) => `extra:${index}`)]
  }
  const published = await readManifest(input.fs, manifestFile)
  if (published) {
    const problem = await verifyRecoveryPointCopy(input.fs, input.recoveryRoot, published)
    if (problem) {
      return refused('integrity_failed', problem)
    }
    if (published.layout !== RECOVERY_POINT_LAYOUT || published.id !== id) {
      return refused('resume_conflict', 'Published recovery point belongs to another operation')
    }
    return { ok: true, recoveryPoint: toRecoveryPoint(input.recoveryRoot, published), copies: 0 }
  }
  const progress = await readProgress(input.fs, progressFile)
  if (progress && (progress.id !== id || progress.inventoryHash !== hash)) {
    return refused('resume_conflict', 'Recovery progress belongs to another operation')
  }
  let available: number
  try {
    available = await input.freeSpace.availableBytes(input.recoveryRoot)
  } catch (error) {
    return refused('io_error', String(error))
  }
  const needed = inventory.preflight.totalBytes + serialize(manifest).length
  if (available < needed) {
    return refused('insufficient_space', `Need ${needed} bytes, have ${available}`)
  }
  const completed = new Set(progress?.completed ?? [])
  let copies = 0
  try {
    for (const entry of entries) {
      const key = entryKey(entry)
      if (completed.has(key)) {
        continue
      }
      const source = entrySourcePath(input, entry)
      const target = copyPath(input.recoveryRoot, id, key)
      const bytes = await input.fs.readFile(source)
      if (sha256(bytes) !== entry.sha256 || bytes.byteLength !== entry.size) {
        return refused('state_changed', `Data changed while copying: ${key}`)
      }
      if (entry.kind === 'sqlite-primary') {
        if (!input.fs.snapshotSqlite || !input.fs.verifySqlite) {
          return refused('copy_unverifiable', 'SQLite adapters are unavailable')
        }
        await input.fs.snapshotSqlite(source, target, entry.profileId)
        if (!(await input.fs.verifySqlite(target, entry.profileId))) {
          return refused('copy_unverifiable', `SQLite copy failed verification: ${key}`)
        }
      } else if (!(await input.fs.writeNew(target, bytes))) {
        const current = await input.fs.readFile(target)
        if (sha256(current) !== entry.sha256) {
          return refused('resume_conflict', `Conflicting staged copy: ${key}`)
        }
      }
      completed.add(key)
      copies += 1
      if (input.failAfterCopies !== undefined && copies >= input.failAfterCopies) {
        return refused('io_error', 'Injected interruption during recovery point copy')
      }
    }
    const finalManifest = await snapshotAdjustedManifest(input, manifest)
    const problem = await verifyRecoveryPointCopy(input.fs, input.recoveryRoot, finalManifest)
    if (problem) {
      return refused('copy_unverifiable', `Pre-publication verification failed: ${problem}`)
    }
    if (!(await input.fs.writeNew(manifestFile, serialize(finalManifest)))) {
      const current = await readManifest(input.fs, manifestFile)
      if (!current || current.id !== id || current.inventoryHash !== finalManifest.inventoryHash) {
        return refused('resume_conflict', 'Recovery point manifest already holds different data')
      }
    }
    await writeProgress(input.fs, progressFile, {
      id,
      inventoryHash: hash,
      completed: [...completed].sort(),
      published: true
    })
    return {
      ok: true,
      recoveryPoint: toRecoveryPoint(input.recoveryRoot, finalManifest),
      copies
    }
  } catch (error) {
    return refused('io_error', String(error))
  }
}

/** SQLite primaries are snapshotted; the published manifest describes those verified copies. */
async function snapshotAdjustedManifest(
  input: RecoveryPointInput,
  manifest: RecoveryManifest
): Promise<RecoveryManifest> {
  const entries: RecoveryManifest['entries'][number][] = []
  for (const entry of manifest.entries) {
    if (entry.kind !== 'sqlite-primary') {
      entries.push(entry)
      continue
    }
    const bytes = await input.fs.readFile(
      copyPath(input.recoveryRoot, manifest.id, entryKey(entry))
    )
    entries.push({ ...entry, sha256: sha256(bytes), size: bytes.byteLength })
  }
  return { ...manifest, entries, inventoryHash: inventoryHash(entries) }
}

async function writeProgress(
  fs: RecoveryFs,
  path: string,
  progress: RecoveryProgress
): Promise<void> {
  await fs.remove(path)
  await fs.replace(path, serialize(progress))
}
