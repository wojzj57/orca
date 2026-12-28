import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import type { DetectedWorktree, DetectedWorktreeListResult } from '../../shared/worktree/types'
import type { WorktreeCatalogVersion } from '../../shared/worktree/catalog/catalog-version'
import type { WindowTitleWorktrees } from '../runtime/workspaces/catalog/workspace-lookups-contract'
import { getLocalWorktreeCatalogVersion } from '../workspaces/catalog/local-worktree-scan-generation'

type TitleRuntime = { parts: { catalog: { windowTitleWorktrees: WindowTitleWorktrees } } }
type TitleRow = Pick<
  DetectedWorktree,
  'displayName' | 'branch' | 'instanceId' | 'isArchived' | 'removalRecorded' | 'hostId'
>
type Listing = { version: WorktreeCatalogVersion; rows: Map<string, TitleRow | undefined> }
type TitleSource = {
  refresh: () => void
  listings: Map<string, Listing>
  latest: Map<string, symbol>
  selection?: { repoId: string; key: string }
}

const sources = new WeakMap<TitleRuntime, TitleSource>()

function isCurrent(repoId: string, version: WorktreeCatalogVersion): boolean {
  const current = getLocalWorktreeCatalogVersion(repoId)
  return current.epoch === version.epoch && current.sequence === version.sequence
}

function isLocalTitleRow(item: DetectedWorktree, repoId: string): boolean {
  return (
    item.repoId === repoId &&
    (item.hostId ?? LOCAL_EXECUTION_HOST_ID) === LOCAL_EXECUTION_HOST_ID &&
    (!item.identity || item.identity.executionHostId === LOCAL_EXECUTION_HOST_ID) &&
    splitWorktreeIdForFilesystem(item.id)?.worktreePath === item.path
  )
}

export function clearDetectedTitleRows(runtime: TitleRuntime, repoId: string, key?: string): void {
  const source = sources.get(runtime)
  if (key) {
    source?.listings.get(repoId)?.rows.delete(key)
    return
  }
  source?.listings.delete(repoId)
  source?.latest.delete(repoId)
}

export function watchMainTitleRows(runtime: TitleRuntime, refresh: () => void): () => void {
  const source: TitleSource = { refresh, listings: new Map(), latest: new Map() }
  sources.set(runtime, source)
  const stop = runtime.parts.catalog.windowTitleWorktrees.onTitleRowsChanged(() => {
    source.listings.clear()
    refresh()
  })
  return () => {
    stop()
    source.listings.clear()
    source.latest.clear()
    if (sources.get(runtime) === source) {
      sources.delete(runtime)
    }
  }
}

export function detectedTitleRow(
  runtime: TitleRuntime,
  key: string | null
): TitleRow | null | undefined {
  const source = sources.get(runtime)
  if (!source) {
    return
  }
  const repoId = key ? splitWorktreeIdForFilesystem(key)?.repoId : undefined
  if (source.selection?.key !== key) {
    source.selection = key && repoId ? { repoId, key } : undefined
  }
  if (!key || !repoId) {
    return
  }
  const listing = source.listings.get(repoId)
  if (!listing) {
    return
  }
  if (!isCurrent(repoId, listing.version)) {
    // The provider may still retry the same request against the new generation.
    source.listings.delete(repoId)
    return
  }
  // Only authoritative absence suppresses a separately saved name.
  return listing.rows.has(key) ? listing.rows.get(key) : null
}

export function beginDetectedTitleListing(
  runtime: TitleRuntime,
  repoId: string
): ((result: DetectedWorktreeListResult) => void) | undefined {
  const source = sources.get(runtime)
  if (!source) {
    return
  }
  const visit = source.selection?.repoId === repoId ? source.selection : undefined
  const request = Symbol()
  source.latest.set(repoId, request)
  return (result) => {
    if (
      sources.get(runtime) !== source ||
      source.latest.get(repoId) !== request ||
      result.repoId !== repoId ||
      !result.authoritative ||
      result.source !== 'git' ||
      !result.catalogVersion
    ) {
      return
    }
    try {
      source.latest.delete(repoId)
      if (!isCurrent(repoId, result.catalogVersion)) {
        return
      }
      if (visit && visit !== source.selection) {
        const previous = source.listings.get(repoId)
        if (!previous) {
          return
        }
        // A recorded removal still has a listing row, so ordinary missing-ID cleanup won't run.
        let removed = false
        let refresh = false
        for (const item of result.worktrees) {
          if (item.removalRecorded !== true || !isLocalTitleRow(item, repoId)) {
            continue
          }
          const cached = previous.rows.get(item.id)
          if (
            !cached ||
            (cached.instanceId &&
              cached.instanceId !== (item.instanceId ?? item.identity?.instanceId)) ||
            (item.identity && item.instanceId && item.identity.instanceId !== item.instanceId)
          ) {
            continue
          }
          previous.rows.delete(item.id)
          removed = true
          refresh ||= source.selection?.key === item.id
        }
        if (!removed && previous.rows.get(visit.key)) {
          previous.rows.set(visit.key, undefined)
          refresh = source.selection?.key === visit.key
        }
        if (refresh) {
          source.refresh()
        }
        return
      }
      const rows: Listing['rows'] = new Map()
      for (const item of result.worktrees) {
        if (!isLocalTitleRow(item, repoId)) {
          continue
        }
        const { id, hostId, displayName, branch, instanceId, isArchived, removalRecorded } = item
        rows.set(id, { hostId, displayName, branch, instanceId, isArchived, removalRecorded })
      }
      source.listings.set(repoId, { version: result.catalogVersion, rows })
      source.refresh()
    } catch {
      // Closing a window must not turn successful discovery into an IPC failure.
    }
  }
}
