import type { Repo } from '../../../../../shared/repository/repo-types'
import type { HostedReviewInfo } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { needsGongfengReviewRead } from './gongfeng-review-scope'
import {
  isStaleMergedGitHubReviewForHead,
  shouldRefetchForLinkedHint,
  shouldRefetchGitHubScopedResultForNoHint,
  type HostedReviewCacheEntry,
  type HostedReviewFetchOptions
} from './hosted-review-cache-state'
import type { LinkedReviewHints } from './hosted-review-cache-identity'

export function needsHostedReviewRefetch(
  cached: HostedReviewCacheEntry<HostedReviewInfo> | undefined,
  repo: Repo | undefined,
  scope: string | null | undefined,
  gongfeng: boolean,
  hintKey: string,
  options?: HostedReviewFetchOptions & LinkedReviewHints
): boolean {
  return (
    (gongfeng &&
      needsGongfengReviewRead(
        cached,
        repo,
        scope,
        options?.currentHeadOid,
        options?.linkedGongfengMR
      )) ||
    shouldRefetchForLinkedHint(cached, hintKey) ||
    shouldRefetchGitHubScopedResultForNoHint(cached, hintKey) ||
    isStaleMergedGitHubReviewForHead(cached, options?.currentHeadOid)
  )
}
