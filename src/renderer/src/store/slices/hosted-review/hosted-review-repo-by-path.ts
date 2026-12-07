import type { Repo } from '../../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'

/** Find the repo a hosted-review cache entry belongs to, preferring execution-host ownership. */
export function findHostedReviewRepoByPath(
  repos: readonly Repo[] | undefined,
  repoPath: string,
  repoId?: string | null,
  repoOwnerExecutionHostId?: string
): Repo | undefined {
  const matches = repos?.filter(
    (candidate) =>
      (repoId ? candidate.id === repoId : candidate.path === repoPath) &&
      (!repoOwnerExecutionHostId || candidate.path === repoPath)
  )
  if (repoOwnerExecutionHostId) {
    return matches?.find(
      (candidate) => getRepoExecutionHostId(candidate) === repoOwnerExecutionHostId
    )
  }
  return matches?.find((candidate) => candidate.path === repoPath) ?? matches?.[0]
}
