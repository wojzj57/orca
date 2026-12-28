import type { AppState } from '@/store/types'
import { resolveQualifiedWorktreeExecutionOwner } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { selectRepoByIdForActiveWorkspace } from '@/store/repos/active-workspace-repository'
import { getIndexedReposById } from '@/store/repos/repository-catalog-index'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  getLocalProjectExecutionRuntimeContext,
  getWslDistroFromPath
} from '@/runtime/hosts/preflight/local-preflight-context'
import { getCachedLocalProjectRuntimeWslContext } from '@/runtime/hosts/preflight/local-preflight-context-cache'
import { getProjectRuntimeFolder } from '@/runtime/hosts/wsl/local-project-runtime-workspace'
import { findFolderWorkspaceCandidateRepos } from '../../../../../shared/folder-workspaces/folder-workspace-execution-host'
import {
  getRepoExecutionHostId,
  getRepoSshConnectionId,
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { GongfengAccountTarget } from '../../settings/navigation/settings-navigation-types'
type Target =
  | { kind: 'unavailable'; hostId?: ExecutionHostId }
  | { kind: 'resolved'; hostId: ExecutionHostId; scopeKind: 'native'; distro?: never }
  | { kind: 'resolved'; hostId: ExecutionHostId; scopeKind: 'wsl'; distro: string }
  | { kind: 'project'; hostId: ExecutionHostId; repo: Repo; worktreeId?: string }

function projectTarget(repo: Repo, worktreeId?: string): Target | null {
  const hostId = getRepoExecutionHostId(repo)
  const host = parseRoutableExecutionHostId(hostId)
  if (!host || host.kind === 'ssh' || getRepoSshConnectionId(repo)) {
    return null
  }
  return worktreeId
    ? { kind: 'project', hostId, repo, worktreeId }
    : { kind: 'project', hostId, repo }
}

function folderKindPaths(repo: Repo): string[] {
  const root = repo.folderUpgradeGitRootPath ?? repo.path
  return root === repo.path ? [root] : [root, repo.path]
}

function conflictingDistros(paths: string[], scope?: GongfengAccountTarget['scope']): boolean {
  const distros = paths
    .map((path) => getWslDistroFromPath(path)?.toLowerCase())
    .filter((distro): distro is string => Boolean(distro))
  if (scope?.kind === 'native') {
    return distros.length > 0
  }
  if (scope?.kind === 'wsl') {
    distros.push(scope.distro.toLowerCase())
  }
  return new Set(distros).size > 1
}

// The account RPC carries only the id, so a matching path cannot disambiguate twins on one host.
function uniqueRepo(state: AppState, id: string, hostId: ExecutionHostId): Repo | undefined {
  const matches = getIndexedReposById(state.repos, id).filter(
    (repo) => getRepoExecutionHostId(repo) === hostId
  )
  return matches.length === 1 ? matches[0] : undefined
}

function folderScope(hostId: ExecutionHostId, paths: string[]): Target {
  const distro = paths.map(getWslDistroFromPath).find((value) => value != null)
  return distro
    ? { kind: 'resolved', hostId, scopeKind: 'wsl', distro }
    : { kind: 'resolved', hostId, scopeKind: 'native' }
}

export function selectGongfengTarget(
  state: AppState,
  visit: GongfengAccountTarget | undefined,
  settingsHostScope: RuntimeClientTarget | undefined
): Target {
  if (visit) {
    const unavailable = { kind: 'unavailable', hostId: visit.hostId } as const
    const host = parseRoutableExecutionHostId(visit.hostId)
    if (!host || host.kind === 'ssh') {
      return unavailable
    }
    let fallback: Target = unavailable
    if (visit.repoId !== undefined || visit.repoPath !== undefined) {
      if (!visit.repoId || !visit.repoPath) {
        return unavailable
      }
      const repo = uniqueRepo(state, visit.repoId, visit.hostId)
      if (!repo || repo.path !== visit.repoPath) {
        return unavailable
      }
      const project = projectTarget(repo)
      const paths = folderKindPaths(repo)
      if (!project || conflictingDistros(paths, visit.scope)) {
        return unavailable
      }
      fallback = repo.kind === 'folder' ? folderScope(visit.hostId, paths) : project
    }
    if (visit.scope?.kind === 'wsl') {
      return {
        kind: 'resolved',
        hostId: visit.hostId,
        scopeKind: 'wsl',
        distro: visit.scope.distro
      }
    }
    if (visit.scope) {
      return { kind: 'resolved', hostId: visit.hostId, scopeKind: 'native' }
    }
    return fallback
  }
  const hostId = settingsHostScope
    ? getRuntimeTargetHostId(settingsHostScope)
    : LOCAL_EXECUTION_HOST_ID
  if (!state.activeWorktreeId && !state.activeRepoId) {
    return { kind: 'resolved', hostId, scopeKind: 'native' }
  }
  const active = activeGongfengTarget(state)
  if (settingsHostScope && active.kind !== 'unavailable' && active.hostId !== hostId) {
    return { kind: 'resolved', hostId, scopeKind: 'native' }
  }
  if (active.kind === 'project' && !uniqueRepo(state, active.repo.id, active.hostId)) {
    return { kind: 'unavailable', hostId: active.hostId }
  }
  return active
}

function resolveFolderProject(
  candidate: Repo,
  folderPath: string,
  hostId: ExecutionHostId
): Target {
  const paths = [...folderKindPaths(candidate), folderPath]
  if (conflictingDistros(paths)) {
    return { kind: 'unavailable', hostId }
  }
  if (candidate.kind === 'folder') {
    return folderScope(hostId, paths)
  }
  const folderDistro = getWslDistroFromPath(folderPath)?.toLowerCase()
  const repoDistro = getWslDistroFromPath(candidate.path)?.toLowerCase()
  if (folderDistro !== repoDistro) {
    return { kind: 'unavailable', hostId }
  }
  const project = projectTarget(candidate)
  return project?.hostId === hostId ? project : { kind: 'unavailable', hostId }
}

function activeFolderTarget(state: AppState, workspaceId: string): Target {
  const host = parseRoutableExecutionHostId(
    getResolvedExecutionHostIdForWorktree(state, workspaceId)
  )
  const folder = getProjectRuntimeFolder(state, workspaceId)
  if (!host || !folder || host.kind === 'ssh' || folder.connectionId) {
    return { kind: 'unavailable' }
  }
  if (host.kind === 'runtime') {
    const candidates = findFolderWorkspaceCandidateRepos(
      {
        folderWorkspaces: [
          {
            ...folder.workspace,
            executionHostId: folder.hostId,
            connectionId: folder.connectionId
          }
        ],
        projectGroups: state.projectGroups,
        repos: state.repos.filter((repo) => getRepoExecutionHostId(repo) === host.id)
      },
      folder.workspace.id
    )
    if (candidates.length === 1) {
      return resolveFolderProject(candidates[0], folder.workspace.folderPath, host.id)
    }
    const hostPlatform = state.runtimeStatusByEnvironmentId.get(host.environmentId)?.status
      ?.hostPlatform
    if (
      candidates.length > 1 ||
      ((!hostPlatform || hostPlatform === 'win32') &&
        !getWslDistroFromPath(folder.workspace.folderPath))
    ) {
      return { kind: 'unavailable', hostId: host.id }
    }
  }
  const runtime =
    host.kind === 'local'
      ? getLocalProjectExecutionRuntimeContext(
          state,
          workspaceId,
          undefined,
          getCachedLocalProjectRuntimeWslContext()
        )
      : undefined
  if (runtime?.status === 'repair-required' && !runtime.repair.preferredRuntime.distro) {
    return { kind: 'unavailable' }
  }
  const runtimeDistro =
    runtime?.status === 'resolved'
      ? runtime.runtime.kind === 'wsl'
        ? runtime.runtime.distro
        : null
      : runtime?.repair.preferredRuntime.distro
  const folderDistro = getWslDistroFromPath(folder.workspace.folderPath)
  if (runtimeDistro && folderDistro && runtimeDistro.toLowerCase() !== folderDistro.toLowerCase()) {
    return { kind: 'unavailable', hostId: host.id }
  }
  const distro = runtimeDistro ?? folderDistro
  return distro
    ? { kind: 'resolved', hostId: host.id, scopeKind: 'wsl', distro }
    : { kind: 'resolved', hostId: host.id, scopeKind: 'native' }
}

function activeGongfengTarget(state: AppState): Target {
  const workspaceId = state.activeWorktreeId
  if (workspaceId === FLOATING_TERMINAL_WORKTREE_ID) {
    return { kind: 'resolved', hostId: LOCAL_EXECUTION_HOST_ID, scopeKind: 'native' }
  }
  if (workspaceId && parseWorkspaceKey(workspaceId)?.type === 'folder') {
    return activeFolderTarget(state, workspaceId)
  }
  const worktreeOwner = workspaceId
    ? resolveQualifiedWorktreeExecutionOwner(
        selectWorktreesByRepo(state),
        state.repos,
        workspaceId,
        state.activeWorkspaceExecutionHostId
      )
    : null
  const repo = workspaceId
    ? (worktreeOwner?.owner ?? null)
    : selectRepoByIdForActiveWorkspace(state, state.activeRepoId)
  const host = parseRoutableExecutionHostId(
    workspaceId
      ? worktreeOwner?.hostId
      : repo
        ? getRepoExecutionHostId(repo)
        : LOCAL_EXECUTION_HOST_ID
  )
  if ((!workspaceId && state.activeRepoId && !repo) || (workspaceId && !repo)) {
    return { kind: 'unavailable' }
  }
  if (!host || host.kind === 'ssh' || (repo && getRepoSshConnectionId(repo))) {
    return { kind: 'unavailable' }
  }
  if (repo && getRepoExecutionHostId(repo) !== host.id) {
    return { kind: 'unavailable' }
  }
  if (repo?.kind === 'folder') {
    const folderPath = getProjectRuntimeFolder(state, workspaceId ?? repo.id)?.workspace.folderPath
    const paths = folderPath ? [...folderKindPaths(repo), folderPath] : folderKindPaths(repo)
    return conflictingDistros(paths)
      ? { kind: 'unavailable', hostId: host.id }
      : folderScope(host.id, paths)
  }
  const project = repo ? projectTarget(repo, worktreeOwner?.worktree.id) : null
  if (repo && !project) {
    return { kind: 'unavailable' }
  }
  return project ?? { kind: 'resolved', hostId: host.id, scopeKind: 'native' }
}
