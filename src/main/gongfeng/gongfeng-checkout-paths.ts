import { dirname, isAbsolute, join, resolve } from 'node:path'
import { lstat, realpath } from 'node:fs/promises'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { isRepoOnCatalogHost } from '../../shared/execution-host/execution-host'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'
import { stripWin32LongPathPrefix } from '../../shared/file-access/windows-path-access'
import { parseWslUncPath, toWindowsWslDrivePath } from '../../shared/file-access/wsl-paths'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { readAllWorktreeMetaForHost } from '../persistence/host-qualified-worktree-meta'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'

export type GongfengCheckoutStore = Pick<
  RuntimeStore,
  'getRepos' | 'getAllWorktreeMeta' | 'getAllWorktreeMetaForHost'
>

// Main-only context: Git subprocess options and cache keys must never serialize the store.
export const gongfengCheckoutStore = Symbol('gongfengCheckoutStore')

function checkoutOnHost(path: string, distro?: string): string | null {
  if (!isAbsolute(path)) {
    return null
  }
  if (process.platform !== 'win32') {
    return resolve(path)
  }
  const normalized = resolve(stripWin32LongPathPrefix(path))
  const unc = parseWslUncPath(normalized)
  return unc && unc.distro.toLowerCase() !== distro?.toLowerCase()
    ? toWindowsWslDrivePath(unc.linuxPath)
    : normalized
}

export async function gongfengCheckoutPaths(
  store?: GongfengCheckoutStore,
  repoPath?: string,
  distro?: string
): Promise<Set<string>> {
  const paths = new Set<string>()
  function add(path: string): void {
    const root = checkoutOnHost(path, distro)
    if (root) {
      paths.add(root)
      const unc = process.platform === 'win32' && parseWslUncPath(root)
      const drive = unc && toWindowsWslDrivePath(unc.linuxPath)
      if (drive) {
        paths.add(drive)
      }
    }
  }
  if (repoPath) {
    add(repoPath)
  }
  if (store) {
    const localIds = new Set<string>()
    for (const repo of store.getRepos().filter(isRepoOnCatalogHost)) {
      if (isFolderRepo(repo) && !repo.hadGitWorktreeCatalog) {
        continue
      }
      localIds.add(repo.id)
      add(repo.path)
    }
    for (const id of Object.keys(readAllWorktreeMetaForHost(store, 'local'))) {
      const worktree = splitWorktreeIdForFilesystem(id)
      if (worktree && localIds.has(worktree.repoId)) {
        add(worktree.worktreePath)
      }
    }
  }
  const canonical = new Set(paths)
  for (const path of paths) {
    try {
      canonical.add(await realpath(path))
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        throw error
      }
    }
  }
  return canonical
}

export function outsideRegisteredGongfengCheckouts(path: string, roots: Set<string>): boolean {
  if (!isAbsolute(path)) {
    return false
  }
  for (const root of roots) {
    if (isPathInsideOrEqual(root, path)) {
      return false
    }
  }
  return true
}

export async function outsideGongfengCheckouts(path: string, roots: Set<string>): Promise<boolean> {
  if (!outsideRegisteredGongfengCheckouts(path, roots)) {
    return false
  }
  // A newly linked worktree may predate its first Orca catalog observation.
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    try {
      await lstat(join(dir, '.git'))
      return false
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        return false
      }
    }
    if (dir === dirname(dir)) {
      return true
    }
  }
}
