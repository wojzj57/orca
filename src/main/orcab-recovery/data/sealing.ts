import { sha256 } from './local-recovery-fs'
import { collectInventory, entrySourcePath, refused } from './inventory'
import {
  copyPath,
  entryKey,
  readProgress,
  serialize,
  type RecoveryProgress
} from './recovery-manifest'
import type { RecoveryFs, RecoveryKind, Result, Seal, SealInput, SealOk } from './types'

export const SEALED_DIRECTORY = 'sealed'
export const SEAL_MANIFEST_NAME = 'manifest.json'
export const SEAL_PROGRESS_NAME = 'progress.json'
export const SEAL_LAYOUT = 'orcab-seal-v1'

export type SealCopyEntry = {
  key: string
  sha256: string
  size: number
  kind: RecoveryKind
  profileId?: string
}

export type SealManifest = {
  layout: typeof SEAL_LAYOUT
  id: string
  createdAt: number
  /** Hash of the live data inventory at seal time, not a hash of the copies. */
  inventoryHash: string
  differenceHash: string
  copies: readonly SealCopyEntry[]
}

export function sealDirectory(recoveryRoot: string, id: string): string {
  return `${recoveryRoot}/${SEALED_DIRECTORY}/${id}`
}

export function sealManifestPath(recoveryRoot: string, id: string): string {
  return `${sealDirectory(recoveryRoot, id)}/${SEAL_MANIFEST_NAME}`
}

/** Sealed copies live under the seal, never under a recovery point's copy tree. */
export function sealCopyPath(recoveryRoot: string, id: string, key: string): string {
  return copyPath(recoveryRoot, `${SEALED_DIRECTORY}/${id}`, key)
}

/** Seal the newest business state before any restore; never overwrite or delete an existing seal. */
export async function sealLatestData(input: SealInput): Promise<Result<SealOk>> {
  const clock = input.clock ?? defaultClock()
  const id = input.sealId ?? clock.randomId()
  const directory = sealDirectory(input.recoveryRoot, id)
  const manifestFile = sealManifestPath(input.recoveryRoot, id)
  const progressFile = `${directory}/${SEAL_PROGRESS_NAME}`
  const inventory = await collectInventory(input, input.fs)
  if (!inventory.ok) {
    return inventory
  }
  const sourceHash = inventory.preflight.inventoryHash
  if (input.inventoryHash !== undefined && sourceHash !== input.inventoryHash) {
    return refused('state_changed', 'Data changed since compatibility evaluation')
  }
  const existing = await readSealManifest(input.fs, manifestFile)
  if (
    existing &&
    (existing.layout !== SEAL_LAYOUT ||
      existing.id !== id ||
      existing.inventoryHash !== sourceHash ||
      existing.differenceHash !== input.differenceHash)
  ) {
    return refused('resume_conflict', 'Seal id already holds different data')
  }
  let available: number
  try {
    available = await input.freeSpace.availableBytes(input.recoveryRoot)
  } catch (error) {
    return refused('io_error', String(error))
  }
  if (
    available <
    inventory.preflight.totalBytes + serialize(inventory.preflight.inventory).length
  ) {
    return refused(
      'insufficient_space',
      `Need ${inventory.preflight.totalBytes} bytes, have ${available}`
    )
  }
  const progress = await readProgress(input.fs, progressFile)
  if (progress && (progress.id !== id || progress.inventoryHash !== sourceHash)) {
    return refused('resume_conflict', 'Seal progress belongs to another operation')
  }
  const completed = new Set(progress?.completed ?? [])
  try {
    await input.fs.mkdirp(directory)
    const results = await copyEntries(
      input,
      id,
      sourceHash,
      inventory.preflight.inventory,
      completed,
      progressFile,
      input.failAfterEntries
    )
    if (!results.ok) {
      return results
    }
    const copies = await describeCopies(
      input.fs,
      input.recoveryRoot,
      id,
      inventory.preflight.inventory
    )
    const manifest: SealManifest = {
      layout: SEAL_LAYOUT,
      id,
      createdAt: clock.now(),
      inventoryHash: sourceHash,
      differenceHash: input.differenceHash,
      copies
    }
    if (!(await input.fs.writeNew(manifestFile, serialize(manifest)))) {
      const current = await readSealManifest(input.fs, manifestFile)
      if (
        !current ||
        current.inventoryHash !== sourceHash ||
        current.differenceHash !== input.differenceHash
      ) {
        return refused('resume_conflict', 'Seal manifest already holds different data')
      }
    }
    await input.fs.replace(`${directory}/.complete`, Buffer.from('done'))
  } catch (error) {
    return refused('io_error', String(error))
  }
  return {
    ok: true,
    seal: {
      id,
      manifestPath: manifestFile,
      inventoryHash: sourceHash,
      differenceHash: input.differenceHash,
      createdAt: clock.now(),
      entryCount: inventory.preflight.inventory.length
    },
    entries: completed.size
  }
}

/** A seal is usable only when it keeps the declared state and every copy matches its checksum. */
export async function verifySeal(
  fs: RecoveryFs,
  recoveryRoot: string,
  seal: Seal
): Promise<string | null> {
  const manifest = await readSealManifest(fs, seal.manifestPath)
  if (!manifest) {
    return 'sealed manifest is unreadable'
  }
  if (
    manifest.layout !== SEAL_LAYOUT ||
    manifest.id !== seal.id ||
    manifest.inventoryHash !== seal.inventoryHash ||
    manifest.differenceHash !== seal.differenceHash ||
    manifest.copies.length !== seal.entryCount
  ) {
    return 'sealed manifest does not match the seal'
  }
  for (const copy of manifest.copies) {
    const path = sealCopyPath(recoveryRoot, seal.id, copy.key)
    const info = await fs.lstat(path).catch(() => null)
    if (info === null || !info.isFile() || info.isSymbolicLink()) {
      return `sealed copy is missing: ${copy.key}`
    }
    const bytes = await fs.readFile(path).catch(() => null)
    if (bytes === null || sha256(bytes) !== copy.sha256 || bytes.byteLength !== copy.size) {
      return `sealed copy checksum mismatch: ${copy.key}`
    }
    if (
      copy.kind === 'sqlite-primary' &&
      fs.verifySqlite &&
      !(await fs.verifySqlite(path, copy.profileId))
    ) {
      return `sealed SQLite copy failed verification: ${copy.key}`
    }
  }
  return null
}

async function copyEntries(
  input: SealInput,
  id: string,
  sourceHash: string,
  entries: readonly SealCopySource[],
  completed: Set<string>,
  progressFile: string,
  failAfterEntries?: number
): Promise<Result<{ value: number }>> {
  let copied = 0
  for (const entry of entries) {
    const key = entryKey(entry)
    if (completed.has(key)) {
      continue
    }
    const source = entrySourcePath(input, entry)
    const target = sealCopyPath(input.recoveryRoot, id, key)
    try {
      const bytes = await input.fs.readFile(source)
      if (sha256(bytes) !== entry.sha256 || bytes.byteLength !== entry.size) {
        return refused('state_changed', `Source changed while sealing: ${key}`)
      }
      if (entry.kind === 'sqlite-primary') {
        if (!input.fs.snapshotSqlite || !input.fs.verifySqlite) {
          return refused('copy_unverifiable', 'SQLite adapters are unavailable')
        }
        await input.fs.snapshotSqlite(source, target, entry.profileId)
        if (!(await input.fs.verifySqlite(target, entry.profileId))) {
          return refused('copy_unverifiable', `SQLite seal failed verification: ${key}`)
        }
      } else if (!(await input.fs.writeNew(target, bytes))) {
        const current = await input.fs.readFile(target)
        if (sha256(current) !== entry.sha256) {
          return refused('resume_conflict', `Conflicting staged copy: ${key}`)
        }
      }
    } catch (error) {
      return refused('io_error', String(error))
    }
    completed.add(key)
    copied += 1
    const progress: RecoveryProgress = {
      id,
      inventoryHash: sourceHash,
      completed: [...completed].sort(),
      published: false
    }
    try {
      await input.fs.remove(progressFile)
      await input.fs.replace(progressFile, serialize(progress))
    } catch (error) {
      return refused('io_error', String(error))
    }
    if (failAfterEntries !== undefined && copied >= failAfterEntries) {
      return refused('io_error', 'Injected interruption while sealing')
    }
  }
  return { ok: true, value: copied }
}

type SealCopySource = {
  relativePath: string
  root: 'userData' | 'orcaHome' | 'extra'
  rootIndex: number
  kind: RecoveryKind
  size: number
  sha256: string
  profileId?: string
}

async function describeCopies(
  fs: RecoveryFs,
  recoveryRoot: string,
  id: string,
  entries: readonly SealCopySource[]
): Promise<SealCopyEntry[]> {
  const copies: SealCopyEntry[] = []
  for (const entry of entries) {
    const key = entryKey(entry)
    const bytes = await fs.readFile(sealCopyPath(recoveryRoot, id, key))
    copies.push({
      key,
      sha256: sha256(bytes),
      size: bytes.byteLength,
      kind: entry.kind,
      ...(entry.profileId ? { profileId: entry.profileId } : {})
    })
  }
  return copies
}

async function readSealManifest(fs: RecoveryFs, path: string): Promise<SealManifest | null> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('layout' in parsed) ||
      parsed.layout !== SEAL_LAYOUT ||
      !('id' in parsed) ||
      typeof parsed.id !== 'string' ||
      !('inventoryHash' in parsed) ||
      typeof parsed.inventoryHash !== 'string' ||
      !('differenceHash' in parsed) ||
      typeof parsed.differenceHash !== 'string' ||
      !('createdAt' in parsed) ||
      typeof parsed.createdAt !== 'number' ||
      !('copies' in parsed) ||
      !Array.isArray(parsed.copies)
    ) {
      return null
    }
    return {
      layout: SEAL_LAYOUT,
      id: parsed.id,
      createdAt: parsed.createdAt,
      inventoryHash: parsed.inventoryHash,
      differenceHash: parsed.differenceHash,
      copies: parsed.copies.filter(
        (copy): copy is SealCopyEntry =>
          typeof copy === 'object' &&
          copy !== null &&
          'key' in copy &&
          typeof copy.key === 'string' &&
          'sha256' in copy &&
          typeof copy.sha256 === 'string' &&
          'size' in copy &&
          typeof copy.size === 'number' &&
          'kind' in copy &&
          typeof copy.kind === 'string'
      )
    }
  } catch {
    return null
  }
}

function defaultClock() {
  return {
    now: () => Date.now(),
    randomId: () => `${Date.now()}-${Math.random().toString(16).slice(2)}`
  }
}
