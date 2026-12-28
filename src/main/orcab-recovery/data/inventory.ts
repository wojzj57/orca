import { isAbsolute, relative, resolve, sep } from 'node:path'
import { assertSafeRelativePath, isRecord, sha256, safeChild } from './local-recovery-fs'
export { assertSafeRelativePath } from './local-recovery-fs'
import {
  classify,
  profileAccessPath,
  databaseStore,
  sqliteGroup,
  validSqliteFamilies
} from './inventory-classification'
import { PROFILE_STATE_DATABASE_FILE_NAME } from '../../../shared/orca-profiles/profile-state-storage-paths'
import type {
  DataLayoutInput,
  ExcludedEntry,
  InventoryEntry,
  ListResult,
  Preflight,
  RecoveryFs,
  Refused,
  Result
} from './types'

export type Root = {
  path: string
  label: InventoryEntry['root']
  index: number
  kind: 'owned' | 'external'
}

export type InventoryResult = {
  preflight: Preflight
  roots: readonly Root[]
}

/** A recovery point never follows links, and never writes outside a caller-owned root. */
export async function collectInventory(
  input: DataLayoutInput,
  fs: RecoveryFs
): Promise<Result<InventoryResult>> {
  const roots = resolveRoots(input)
  if (roots.some((root, index) => roots.findIndex((other) => other.path === root.path) !== index)) {
    return refused('unsafe_path', 'Data roots must be distinct')
  }
  for (let index = 0; index < roots.length; index++) {
    for (let later = index + 1; later < roots.length; later++) {
      if (
        isNested(roots[index].path, roots[later].path) ||
        isNested(roots[later].path, roots[index].path)
      ) {
        return refused('unsafe_path', 'Data roots must not contain one another')
      }
    }
  }
  const inventory: InventoryEntry[] = []
  const excluded: ExcludedEntry[] = []
  try {
    for (const root of roots) {
      const info = await fs.lstat(root.path)
      if (info === null) {
        continue
      }
      if (info.isSymbolicLink() || !info.isDirectory()) {
        return refused('unsafe_path', `Data root is not a plain directory: ${root.label}`)
      }
      const walked = await walk(root, '', fs)
      if (!walked.ok) {
        return walked
      }
      for (const entry of walked.value) {
        if ('reason' in entry) {
          excluded.push(entry)
          continue
        }
        inventory.push({
          relativePath: entry.relativePath,
          root: root.label,
          rootIndex: root.index,
          kind: entry.kind,
          size: entry.size,
          mtimeMs: entry.mtimeMs,
          sha256: entry.sha256,
          ...(entry.profileId ? { profileId: entry.profileId } : {}),
          ...(entry.kind.startsWith('sqlite-')
            ? { sqliteGroup: sqliteGroup(entry.relativePath) }
            : {})
        })
      }
    }
  } catch (error) {
    return refused('io_error', String(error))
  }
  // points/sealed/<UUID>/copies/<short sibling> needs 71 characters plus SQLite's journal reserve.
  if (
    process.platform === 'win32' &&
    resolve(input.recoveryRoot).length > 180 &&
    inventory.some((entry) => entry.kind === 'sqlite-primary')
  ) {
    return refused(
      'unsafe_path',
      'Choose a shorter recovery directory (at most 180 characters) for SQLite snapshots.'
    )
  }
  if (!validSqliteFamilies(inventory)) {
    return refused('copy_unverifiable', 'Incomplete or conflicting SQLite family')
  }
  inventory.sort((left, right) =>
    `${left.root}:${left.rootIndex}:${left.relativePath}`.localeCompare(
      `${right.root}:${right.rootIndex}:${right.relativePath}`
    )
  )
  return {
    ok: true,
    preflight: {
      profiles: await readProfiles(input.userDataPath, fs, inventory),
      inventory,
      excluded,
      totalBytes: inventory.reduce((total, entry) => total + entry.size, 0),
      inventoryHash: inventoryHash(inventory)
    },
    roots
  }
}

export function resolveRoots(input: DataLayoutInput): Root[] {
  return [
    { path: resolve(input.userDataPath), label: 'userData', index: 0, kind: 'owned' },
    { path: resolve(input.orcaHome), label: 'orcaHome', index: 0, kind: 'owned' },
    ...(input.extraRoots ?? []).map((path, index) => ({
      path: resolve(path),
      label: 'extra' as const,
      index,
      kind: 'external' as const
    }))
  ]
}

export function inventoryHash(inventory: readonly InventoryEntry[]): string {
  return sha256(
    Buffer.from(
      JSON.stringify(
        inventory.map((entry) => [
          entry.root,
          entry.rootIndex,
          entry.relativePath,
          entry.kind,
          entry.size,
          entry.sha256,
          entry.profileId ?? ''
        ])
      )
    )
  )
}

export function rootForEntry(
  input: DataLayoutInput,
  entry: Pick<InventoryEntry, 'root' | 'rootIndex'>
): string {
  switch (entry.root) {
    case 'userData':
      return input.userDataPath
    case 'orcaHome':
      return input.orcaHome
    case 'extra':
      return input.extraRoots?.[entry.rootIndex] ?? ''
  }
}

export function entrySourcePath(
  input: DataLayoutInput,
  entry: Pick<InventoryEntry, 'root' | 'rootIndex' | 'relativePath'>
): string {
  const root = rootForEntry(input, entry)
  if (!root) {
    throw new Error('Recovery entry references an unknown root')
  }
  return safeChild(root, entry.relativePath)
}

export function assertInsideRoot(root: string, path: string): void {
  const rel = relative(resolve(root), resolve(path))
  if (rel === '' || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
    throw new Error('Recovery path escapes its owned root')
  }
  assertSafeRelativePath(rel.replaceAll('\\', '/'))
}

type WalkEntry =
  | ExcludedEntry
  | {
      relativePath: string
      kind: InventoryEntry['kind']
      size: number
      mtimeMs: number
      sha256: string
      profileId?: string
    }

async function walk(root: Root, prefix: string, fs: RecoveryFs): Promise<ListResult<WalkEntry[]>> {
  const entries: WalkEntry[] = []
  const directory = prefix ? safeChild(root.path, prefix) : root.path
  let names: string[]
  try {
    names = (await fs.readdir(directory)).sort()
  } catch (error) {
    return refused('io_error', String(error))
  }
  for (const name of names) {
    if (name.includes('/') || name.includes('\\')) {
      return refused('unsafe_path', 'Invalid directory entry')
    }
    const relativePath = prefix ? `${prefix}/${name}` : name
    try {
      assertSafeRelativePath(relativePath)
    } catch (error) {
      return refused('unsafe_path', String(error))
    }
    const path = safeChild(root.path, relativePath)
    let info: Awaited<ReturnType<RecoveryFs['lstat']>>
    try {
      info = await fs.lstat(path)
    } catch (error) {
      return refused('io_error', String(error))
    }
    if (info === null) {
      continue
    }
    if (info.isSymbolicLink()) {
      return refused('symlink_in_tree', `Symbolic link in data tree: ${relativePath}`)
    }
    if (info.isDirectory()) {
      if (profileAccessPath(root.label, relativePath)) {
        continue
      }
      const children = await walk(root, relativePath, fs)
      if (!children.ok) {
        return children
      }
      entries.push(...children.value)
      continue
    }
    if (!info.isFile()) {
      return refused('unsafe_path', `Unsupported file type: ${relativePath}`)
    }
    const { kind, exclude } = classify(relativePath, root.label)
    if (exclude) {
      entries.push({ relativePath, root: root.label, reason: exclude })
      continue
    }
    const profileId = profileIdFromPath(relativePath)
    if (kind.startsWith('sqlite-')) {
      const store = databaseStore(sqliteGroup(relativePath))
      if (
        root.label !== 'userData' ||
        !store ||
        (store === PROFILE_STATE_DATABASE_FILE_NAME && !profileId)
      ) {
        return refused('copy_unverifiable', 'Unrecognized SQLite location')
      }
    }
    let bytes: Uint8Array
    try {
      bytes = await fs.readFile(path)
    } catch (error) {
      return refused('io_error', String(error))
    }
    entries.push({
      relativePath,
      kind,
      size: info.size,
      mtimeMs: info.mtimeMs,
      sha256: sha256(bytes),
      ...(profileId ? { profileId } : {})
    })
  }
  return { ok: true, value: entries }
}

function profileIdFromPath(relativePath: string): string | undefined {
  const parts = relativePath.split('/')
  const index = parts.indexOf('profiles')
  return index !== -1 && index + 1 < parts.length - 1 ? parts[index + 1] : undefined
}

async function readProfiles(
  userDataPath: string,
  fs: RecoveryFs,
  inventory: readonly InventoryEntry[]
): Promise<Preflight['profiles']> {
  let profiles: { id: string }[]
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(await fs.readFile(safeChild(userDataPath, 'orca-profile-index.json'))).toString(
        'utf8'
      )
    )
    if (!isRecord(parsed) || !Array.isArray(parsed.profiles)) {
      return []
    }
    profiles = parsed.profiles.flatMap((profile) =>
      isRecord(profile) && typeof profile.id === 'string' ? [{ id: profile.id }] : []
    )
  } catch {
    return []
  }
  return profiles.map(({ id }) => {
    const hasJson = inventory.some(
      (entry) => entry.relativePath === `profiles/${id}/orca-data.json`
    )
    const hasDb = inventory.some(
      (entry) => entry.relativePath === `profiles/${id}/${PROFILE_STATE_DATABASE_FILE_NAME}`
    )
    return {
      id,
      storage:
        hasJson && hasDb
          ? ('both' as const)
          : hasDb
            ? ('sqlite-only' as const)
            : hasJson
              ? ('json-only' as const)
              : ('neither' as const)
    }
  })
}

function isNested(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function refused(reason: Refused['reason'], detail: string): Refused {
  return { ok: false, reason, detail }
}
