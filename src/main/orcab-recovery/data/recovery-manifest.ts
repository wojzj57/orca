import { profileAccessPath } from './inventory-classification'
import { sha256, isRecord, safeChild } from './local-recovery-fs'
import { assertSafeRelativePath, inventoryHash } from './inventory'
import {
  RECOVERY_POINT_LAYOUT,
  type InventoryEntry,
  type RecoveryFs,
  type RecoveryPoint
} from './types'

export type RecoveryManifest = {
  layout: typeof RECOVERY_POINT_LAYOUT
  id: string
  createdAt: number
  inventoryHash: string
  totalBytes: number
  entries: readonly InventoryEntry[]
  /** Root labels only; absolute paths from a manifest are never used as destinations. */
  roots: readonly string[]
}

export type RecoveryProgress = {
  id: string
  inventoryHash: string
  completed: readonly string[]
  published: boolean
}

export const MANIFEST_NAME = 'manifest.json'
export const PROGRESS_NAME = 'progress.json'
export const COPIES_DIRECTORY = 'copies'

export function recoveryPointDirectory(recoveryRoot: string, id: string): string {
  assertSafeRelativePath(`points/${id}`)
  return safeChild(recoveryRoot, `points/${id}`)
}

export function manifestPath(recoveryRoot: string, id: string): string {
  return safeChild(recoveryPointDirectory(recoveryRoot, id), MANIFEST_NAME)
}

export function progressPath(recoveryRoot: string, id: string): string {
  return safeChild(recoveryPointDirectory(recoveryRoot, id), PROGRESS_NAME)
}

export function copyPath(recoveryRoot: string, id: string, relativePath: string): string {
  assertSafeRelativePath(relativePath)
  const safeName = Buffer.from(relativePath).toString('hex')
  return safeChild(recoveryPointDirectory(recoveryRoot, id), `${COPIES_DIRECTORY}/${safeName}`)
}

export function entryKey(
  entry: Pick<InventoryEntry, 'root' | 'rootIndex' | 'relativePath'>
): string {
  return `${entry.root}:${entry.rootIndex}:${entry.relativePath}`
}

export async function readManifest(fs: RecoveryFs, path: string): Promise<RecoveryManifest | null> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    if (
      !isRecord(parsed) ||
      parsed.layout !== RECOVERY_POINT_LAYOUT ||
      typeof parsed.id !== 'string' ||
      typeof parsed.createdAt !== 'number' ||
      typeof parsed.inventoryHash !== 'string' ||
      typeof parsed.totalBytes !== 'number' ||
      !Array.isArray(parsed.entries)
    ) {
      return null
    }
    const entries: InventoryEntry[] = []
    for (const entry of parsed.entries) {
      if (
        !isRecord(entry) ||
        typeof entry.relativePath !== 'string' ||
        profileAccessPath(entry.root, entry.relativePath)
      ) {
        return null
      }
      const validated = validatedEntry(entry)
      if (validated === null) {
        return null
      }
      entries.push(validated)
    }
    return {
      layout: RECOVERY_POINT_LAYOUT,
      id: parsed.id,
      createdAt: parsed.createdAt,
      inventoryHash: parsed.inventoryHash,
      totalBytes: parsed.totalBytes,
      entries,
      roots: Array.isArray(parsed.roots)
        ? parsed.roots.filter((root): root is string => typeof root === 'string')
        : []
    }
  } catch {
    return null
  }
}

export async function readProgress(fs: RecoveryFs, path: string): Promise<RecoveryProgress | null> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    if (
      !isRecord(parsed) ||
      typeof parsed.id !== 'string' ||
      typeof parsed.inventoryHash !== 'string' ||
      !Array.isArray(parsed.completed) ||
      typeof parsed.published !== 'boolean'
    ) {
      return null
    }
    return {
      id: parsed.id,
      inventoryHash: parsed.inventoryHash,
      completed: parsed.completed.filter((key): key is string => typeof key === 'string'),
      published: parsed.published
    }
  } catch {
    return null
  }
}

const RECOVERY_KINDS = new Set<InventoryEntry['kind']>([
  'sqlite-primary',
  'sqlite-wal',
  'sqlite-shm',
  'sqlite-journal',
  'business',
  'attachment',
  'bot-state',
  'connector-state',
  'scheduler-state'
])

function isRecoveryKind(value: unknown): boolean {
  for (const kind of RECOVERY_KINDS) {
    if (kind === value) {
      return true
    }
  }
  return false
}

function recoveryKind(value: unknown): InventoryEntry['kind'] {
  for (const kind of RECOVERY_KINDS) {
    if (kind === value) {
      return kind
    }
  }
  return 'business'
}

function validatedEntry(entry: Record<string, unknown>): InventoryEntry | null {
  if (
    !isRecoveryKind(entry.kind) ||
    typeof entry.size !== 'number' ||
    !Number.isSafeInteger(entry.size) ||
    entry.size < 0 ||
    typeof entry.mtimeMs !== 'number' ||
    typeof entry.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(entry.sha256) ||
    typeof entry.rootIndex !== 'number' ||
    !Number.isSafeInteger(entry.rootIndex) ||
    entry.rootIndex < 0 ||
    !['userData', 'orcaHome', 'extra'].includes(String(entry.root)) ||
    (entry.profileId !== undefined && typeof entry.profileId !== 'string') ||
    (entry.sqliteGroup !== undefined && typeof entry.sqliteGroup !== 'string')
  ) {
    return null
  }
  return {
    relativePath: String(entry.relativePath),
    root: entry.root === 'orcaHome' || entry.root === 'extra' ? entry.root : 'userData',
    rootIndex: typeof entry.rootIndex === 'number' ? entry.rootIndex : 0,
    kind: recoveryKind(entry.kind),
    size: typeof entry.size === 'number' ? entry.size : 0,
    mtimeMs: typeof entry.mtimeMs === 'number' ? entry.mtimeMs : 0,
    sha256: typeof entry.sha256 === 'string' ? entry.sha256 : '',
    ...(typeof entry.profileId === 'string' ? { profileId: entry.profileId } : {}),
    ...(typeof entry.sqliteGroup === 'string' ? { sqliteGroup: entry.sqliteGroup } : {})
  }
}

export function serialize(value: unknown): Uint8Array {
  return Buffer.from(JSON.stringify(value))
}

export function manifestHash(manifest: RecoveryManifest): string {
  return sha256(serialize(manifest))
}

export function toRecoveryPoint(recoveryRoot: string, manifest: RecoveryManifest): RecoveryPoint {
  return {
    id: manifest.id,
    layout: RECOVERY_POINT_LAYOUT,
    manifestPath: manifestPath(recoveryRoot, manifest.id),
    progressPath: progressPath(recoveryRoot, manifest.id),
    createdAt: manifest.createdAt,
    inventoryHash: manifest.inventoryHash,
    totalBytes: manifest.totalBytes,
    entryCount: manifest.entries.length
  }
}

/** Verify the published copy byte-for-byte against the manifest; rejects unknown or unsafe entries. */
export async function verifyRecoveryPointCopy(
  fs: RecoveryFs,
  recoveryRoot: string,
  manifest: RecoveryManifest
): Promise<string | null> {
  if (manifest.inventoryHash !== inventoryHash(manifest.entries)) {
    return 'manifest inventory hash mismatch'
  }
  const keys = new Set<string>()
  for (const entry of manifest.entries) {
    try {
      assertSafeRelativePath(entry.relativePath)
    } catch {
      return `unsafe manifest path: ${entry.relativePath}`
    }
    const key = entryKey(entry)
    if (keys.has(key)) {
      return `duplicate manifest entry: ${key}`
    }
    keys.add(key)
    const path = copyPath(recoveryRoot, manifest.id, key)
    let info: Awaited<ReturnType<RecoveryFs['lstat']>>
    try {
      info = await fs.lstat(path)
    } catch {
      return `unreadable copy: ${key}`
    }
    if (info === null || !info.isFile() || info.isSymbolicLink()) {
      return `missing copy: ${key}`
    }
    let bytes: Uint8Array
    try {
      bytes = await fs.readFile(path)
    } catch {
      return `unreadable copy: ${key}`
    }
    if (sha256(bytes) !== entry.sha256 || bytes.byteLength !== entry.size) {
      return `copy checksum mismatch: ${key}`
    }
    if (
      entry.kind === 'sqlite-primary' &&
      fs.verifySqlite &&
      !(await fs.verifySqlite(path, entry.profileId))
    ) {
      return `sqlite copy failed verification: ${key}`
    }
  }
  return null
}
