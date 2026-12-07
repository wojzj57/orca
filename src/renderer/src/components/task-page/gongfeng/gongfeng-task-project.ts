import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { parseGongfengRemote } from '../../../../../shared/gongfeng/gongfeng-remote'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { isProjectRemoteIdentityPending } from '../../../../../shared/project/host-setup/project-host-setup-projection'

export function getGongfengTaskProject(repo: Repo) {
  if (!isGitRepoKind(repo)) {
    return null
  }
  const remote = repo.gitRemoteIdentity
  const path = remote && parseGongfengRemote(remote.remoteUrl)
  // The catalog can represent upstream. Only the owning runtime can identify this checkout's origin.
  if (
    !path &&
    !(remote && remote.remoteName !== 'origin') &&
    !isProjectRemoteIdentityPending(repo)
  ) {
    return null
  }
  const hostId = getRepoExecutionHostId(repo)
  const selector = { repoPath: repo.path, repoId: repo.id, repoOwnerExecutionHostId: hostId }
  return {
    label: remote?.remoteName === 'origin' && path ? path : repo.displayName,
    recognized: !!path,
    hostId,
    selector,
    key: JSON.stringify([hostId, repo.id, repo.path, remote?.canonicalKey, remote?.remoteName])
  }
}

export type GongfengTaskProject = NonNullable<ReturnType<typeof getGongfengTaskProject>>

export function getGongfengTaskProjects(repos: readonly Repo[]): GongfengTaskProject[] {
  return repos.map(getGongfengTaskProject).filter((project) => project !== null)
}
