import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { parseHostAuthorityKey } from '../../../../../../shared/execution-host/host-authority'
import { normalizePRCheckHeadSha } from '../../../../../../shared/github/checks/pr-check-head'
import { gongfengFailure } from '../../../../../../shared/gongfeng/gongfeng-contracts'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { getGongfengChecks } from '@/runtime/repository-gongfeng/gongfeng-client'
import { matchesGongfengRead } from '@/store/slices/hosted-review/gongfeng-review-scope'
import { gongfengCheckToPRCheckDetail } from '../presentation/gongfeng-check-presentation'
import type { GongfengChecksRead } from '../presentation/gongfeng-checks-list'

export async function readGongfengPanelChecks({
  repo,
  worktree,
  review,
  wakeWslDistro,
  background
}: {
  repo: Repo
  worktree: Worktree
  review: HostedReviewInfo
  wakeWslDistro: boolean
  background: boolean
}): Promise<{
  read: GongfengChecksRead
  checks: ReturnType<typeof gongfengCheckToPRCheckDetail>[]
}> {
  const owner = getRepoExecutionHostId(repo)
  const authority = parseHostAuthorityKey(owner)
  if (authority?.at !== 'local' || repo.connectionId) {
    return { read: gongfengFailure('unsupported-scope'), checks: [] }
  }
  const identity = review.gongfeng
  if (
    !identity ||
    identity.iid !== review.number ||
    !matchesGongfengRead(repo, worktree.linkedGongfengMR, review)
  ) {
    return { read: gongfengFailure('identity-mismatch'), checks: [] }
  }
  const head = normalizePRCheckHeadSha(review.headSha)
  if (review.state === 'open' && !head) {
    return {
      read: {
        ok: false,
        error: review.gongfengHeadError === 'not-found' ? 'missing-branch' : 'missing-head'
      },
      checks: []
    }
  }
  const result = await getGongfengChecks(
    { repoPath: repo.path, repoId: repo.id, repoOwnerExecutionHostId: owner },
    identity,
    wakeWslDistro,
    background
  )
  if (!result.ok) {
    return { read: result, checks: [] }
  }
  if (head && normalizePRCheckHeadSha(result.value.headSha) !== head) {
    return { read: gongfengFailure('identity-mismatch'), checks: [] }
  }
  return { read: result, checks: result.value.checks.map(gongfengCheckToPRCheckDetail) }
}
