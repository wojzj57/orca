import type { AppState } from '@/store/types'
import { matchesCreatedReview } from '@/store/slices/hosted-review/paired-gongfeng-review-readback'
import { refreshHostedReviewCard } from '@/store/slices/hosted-review/hosted-review-card-refresh'
import { resolveCreatedHostedReviewLink } from '../../source-control/review/source-control-created-review-link'
import type { CreatedHostedReview } from '../../source-control/review/hosted-review-creation-state'
import type { CreatedReviewTarget } from './created-review-foreground'
import { showHostedReviewReceipt } from './hosted-review-receipt'

export async function linkCreatedGongfengReview(
  target: CreatedReviewTarget,
  review: CreatedHostedReview,
  {
    updateWorktreeMeta,
    fetchHostedReviewForBranch,
    isForeground,
    onForeground,
    existing
  }: Pick<AppState, 'updateWorktreeMeta' | 'fetchHostedReviewForBranch'> & {
    isForeground: () => boolean
    onForeground: () => void
    existing?: boolean
  }
): Promise<void> {
  const showReceipt = () => {
    if (!existing) {
      showHostedReviewReceipt('gongfeng', review, target.worktreeId)
    }
  }
  if (
    !target.receiptGuard ||
    !target.gongfengIdentity ||
    !matchesCreatedReview(review, target.gongfengIdentity) ||
    !target.isCurrent()
  ) {
    showReceipt()
    return
  }
  const link = resolveCreatedHostedReviewLink(
    'gongfeng',
    review.number,
    review.url,
    review.gongfeng
  )
  const saved = await updateWorktreeMeta(target.worktreeId, link.worktree, {
    executionHostId: target.executionHostId,
    shouldApply: target.shouldApply,
    receiptGuard: target.receiptGuard,
    suppressHostedReviewRefresh: true
  }).catch(() => null)
  if (!saved?.ok || !target.isCurrent()) {
    showReceipt()
    return
  }
  if (isForeground()) {
    onForeground()
  } else {
    showReceipt()
  }
  await refreshHostedReviewCard(fetchHostedReviewForBranch, {
    repoPath: target.repoPath,
    repoId: target.repoId,
    branch: target.branch,
    repoOwnerExecutionHostId: target.executionHostId,
    ...link.lookup
  }).catch(() => undefined)
}
