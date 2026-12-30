import { basename } from 'node:path'
import { getFolderWorkspaceWorktreeHostId } from '../../shared/folder-workspaces/folder-workspace-worktree'
import { MAIN_WINDOW_KEY, workspaceIdentityOf } from '../../shared/window-ownership/window-claims'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/workspace/identity/floating-workspace-id'
import {
  getWorktreePathBasenameFromId,
  splitWorktreeIdForFilesystem
} from '../../shared/worktree/id'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { clearDetectedTitleRows, detectedTitleRow } from './detected-worktree-title'

/** Main holds no claims. Read its own saved view, never a focused secondary window. */
export function mainWorkspaceTitle(runtime: OrcaRuntimeService): string {
  const ownership = runtime.parts.window.windowOwnership
  const current = ownership.activeWorkspaceOf(MAIN_WINDOW_KEY)
  if (!current || current.workspaceKey === FLOATING_TERMINAL_WORKTREE_ID) {
    detectedTitleRow(runtime, null)
    return ''
  }
  const { hostId, workspaceKey } = current
  if (ownership.ownerOf(workspaceIdentityOf(hostId, workspaceKey)) !== MAIN_WINDOW_KEY) {
    detectedTitleRow(runtime, null)
    return ''
  }
  const detected = detectedTitleRow(
    runtime,
    hostId === LOCAL_EXECUTION_HOST_ID ? workspaceKey : null
  )
  const store = runtime.parts.host.requireStore()
  const scope = parseWorkspaceKey(workspaceKey)
  if (scope?.type === 'folder') {
    const folder = store.getFolderWorkspace?.(scope.folderWorkspaceId)
    if (folder && getFolderWorkspaceWorktreeHostId(folder) === hostId) {
      return folder.isArchived ? '' : folder.name?.trim() || basename(folder.folderPath)
    }
    if (!runtime.parts.sidebar.pairedServerRows) {
      return ''
    }
  }
  const produced = runtime.parts.sidebar.workspaceRows?.resolvedWorktrees()
  if (!produced && detected === null) {
    return ''
  }
  const worktree = produced
    ? produced.find(
        (item) => item.id === workspaceKey && (item.hostId ?? LOCAL_EXECUTION_HOST_ID) === hostId
      )
    : (detected ?? runtime.parts.catalog.windowTitleWorktrees.lookup(hostId, workspaceKey))
  const paired = worktree
    ? undefined
    : runtime.parts.sidebar.pairedServerRows
        ?.peekSnapshot()
        .servers.find((server) => server.hostId === hostId)
        ?.rows.find((item) => item.worktreeId === workspaceKey)
  const row = worktree ?? paired
  const repoId = splitWorktreeIdForFilesystem(workspaceKey)?.repoId
  const registrations = repoId ? store.getRepoRegistrations?.(repoId) : undefined
  if (
    !paired &&
    registrations &&
    !registrations.some((repo) => getRepoExecutionHostId(repo) === hostId)
  ) {
    if (repoId && hostId === LOCAL_EXECUTION_HOST_ID) {
      clearDetectedTitleRows(runtime, repoId)
    }
    return ''
  }
  const saved =
    scope?.type === 'folder' ? undefined : store.peekWorktreeMetaForHost?.(workspaceKey, hostId)
  // A legacy hostless name cannot disambiguate two registrations of the same repo.
  const unambiguous = registrations
    ? registrations.length === 1
    : hostId === LOCAL_EXECUTION_HOST_ID
  const meta = saved?.hostId || (!paired && unambiguous) ? saved : undefined
  if (
    meta?.isArchived ||
    (meta?.hostId && meta.hostId !== hostId) ||
    (meta?.instanceId && row?.instanceId && meta.instanceId !== row.instanceId) ||
    row?.isArchived ||
    worktree?.removalRecorded ||
    (worktree?.hostId && worktree.hostId !== hostId)
  ) {
    if (repoId && hostId === LOCAL_EXECUTION_HOST_ID) {
      clearDetectedTitleRows(runtime, repoId, workspaceKey)
    }
    return ''
  }
  const explicit = meta?.displayNameIsPinned === false ? '' : meta?.displayName?.trim()
  if (explicit || !row) {
    return explicit || ''
  }
  const branch = row.branch?.replace(/^refs\/heads\//, '').trim()
  return (
    (meta && branch) ||
    row.displayName?.trim() ||
    branch ||
    getWorktreePathBasenameFromId(workspaceKey) ||
    ''
  )
}
