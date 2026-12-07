import { cnbPullWebUrl } from '../../../../../../shared/cnb/contracts/cnb-platform-reads'
import { parseCnbRepository } from '../../../../../../shared/cnb/identity/cnb-repository'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'

export function cnbLinkedReviewNumber(
  repo: Repo,
  worktree: Worktree | null | undefined
): number | null {
  const item = worktree?.linkedWorkItem
  const owner = getRepoExecutionHostId(repo)
  const context = worktree?.linkedTaskSourceContext
  const repository = parseCnbRepository(repo.gitRemoteIdentity?.remoteUrl ?? '')
  if (
    !repository ||
    !worktree ||
    worktree.repoId !== repo.id ||
    (worktree.hostId != null && worktree.hostId !== owner) ||
    item?.provider !== 'cnb' ||
    item.type !== 'pr' ||
    item.repoId !== repo.id ||
    !Number.isSafeInteger(item.number) ||
    item.number <= 0 ||
    item.url !== cnbPullWebUrl(repository, String(item.number)) ||
    (context != null &&
      (context.provider !== 'cnb' ||
        context.repoId !== repo.id ||
        context.hostId !== owner ||
        (context.providerIdentity != null &&
          (context.providerIdentity.provider !== 'cnb' ||
            context.providerIdentity.repositoryPath !== repository.path))))
  ) {
    return null
  }
  return item.number
}
