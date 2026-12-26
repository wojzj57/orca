import {
  hostedReviewBranchLookupArgs,
  requestHostedReviewForBranch
} from './hosted-review-cache-state'
import type { HostedReviewFetchOptions } from './hosted-review-cache-state'
import type { LinkedReviewHints } from './hosted-review-cache-identity'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { HostedReviewInfo } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'

/** Task members can be path-only. Use their host's review cache, never a same-path repo on another host. */
export function readTaskFolderHostedReview(
  repoPath: string,
  branch: string,
  route: { target: RuntimeClientTarget; worktreeId: string },
  options: (HostedReviewFetchOptions & LinkedReviewHints) | undefined
): Promise<HostedReviewInfo | null> {
  const args = {
    ...hostedReviewBranchLookupArgs(branch, options),
    taskFolderWorktreeId: route.worktreeId
  }
  return requestHostedReviewForBranch(
    route.target,
    { repo: repoPath, ...args },
    { repoPath, ...args }
  ).then(({ review }) => review)
}
