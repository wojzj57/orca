import { useMemo } from 'react'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import {
  forgeReviewPublishProvider,
  hasVerifiedForgeReviewPublishTarget
} from '../../../../../../shared/source-control/hosted-review/forge-review-publish-target'
import {
  hasPositiveHostedReviewNumberLink,
  hasResolvableHostedReviewPushTargetLink,
  resolveHostedReviewPushTargetForActions
} from '../../../../../../shared/source-control/hosted-review/hosted-review-push-target'
import type { SourceControlWorktreeContext } from '../listing/use-worktree-context'

export function useSourceControlLinkedReviews({
  activePrFromQueue,
  activeRepo,
  activeWorktree,
  branchName,
  hostedReview,
  hostedReviewEntry,
  remoteStatus
}: {
  activePrFromQueue: SourceControlWorktreeContext['activePrFromQueue']
  activeRepo: SourceControlWorktreeContext['activeRepo']
  activeWorktree: SourceControlWorktreeContext['activeWorktree']
  branchName: string
  hostedReview: HostedReviewInfo | null
  hostedReviewEntry: SourceControlWorktreeContext['hostedReviewEntry']
  remoteStatus: SourceControlWorktreeContext['remoteStatus']
}) {
  const linkedGitHubPR = activeWorktree?.linkedPR ?? null
  const fallbackGitHubPRNumber = linkedGitHubPR == null ? (activePrFromQueue?.number ?? null) : null
  const linkedGitLabMR = activeWorktree?.linkedGitLabMR ?? null
  const linkedBitbucketPR = activeWorktree?.linkedBitbucketPR ?? null
  const linkedAzureDevOpsPR = activeWorktree?.linkedAzureDevOpsPR ?? null
  const linkedGongfengMR = activeWorktree?.linkedGongfengMR ?? null
  const linkedGiteaPR = activeWorktree?.linkedGiteaPR ?? null
  const forgeReviewLinked = forgeReviewPublishProvider(activeWorktree) !== null
  const forgeReviewTargetUnavailable =
    forgeReviewLinked && !hasVerifiedForgeReviewPublishTarget(activeWorktree)
  const hasHostedReviewLink =
    forgeReviewLinked ||
    hasPositiveHostedReviewNumberLink({
      linkedGitHubPR,
      fallbackGitHubPR: fallbackGitHubPRNumber,
      linkedGitLabMR,
      linkedBitbucketPR,
      linkedAzureDevOpsPR,
      linkedGongfengMR,
      linkedGiteaPR
    })
  // SSH repos never fetch live reviews; treating them as loading would permanently block Publish Branch.
  const isHostedReviewStateLoading =
    !forgeReviewTargetUnavailable &&
    !activeRepo?.connectionId &&
    hasHostedReviewLink &&
    hostedReviewEntry === undefined
  const hasResolvableReviewPushTargetLink =
    forgeReviewLinked ||
    hasResolvableHostedReviewPushTargetLink({
      linkedGitHubPR,
      fallbackGitHubPR: fallbackGitHubPRNumber,
      linkedGitLabMR
    })
  const {
    canUseHostedReviewPushTarget,
    hostedReviewStateForActions,
    upstreamStatusForActions: remoteStatusForActions
  } = useMemo(
    () =>
      resolveHostedReviewPushTargetForActions({
        hasHostedReviewLink,
        hasResolvableHostedReviewPushTargetLink: hasResolvableReviewPushTargetLink,
        hostedReviewState: forgeReviewTargetUnavailable ? 'open' : (hostedReview?.state ?? null),
        isHostedReviewStateLoading,
        pushTarget: forgeReviewTargetUnavailable ? undefined : activeWorktree?.pushTarget,
        upstreamStatus: forgeReviewTargetUnavailable
          ? { hasUpstream: false, ahead: 0, behind: 0 }
          : remoteStatus,
        branchName
      }),
    [
      activeWorktree?.pushTarget,
      branchName,
      forgeReviewTargetUnavailable,
      hasHostedReviewLink,
      hasResolvableReviewPushTargetLink,
      hostedReview?.state,
      isHostedReviewStateLoading,
      remoteStatus
    ]
  )

  return {
    canUseHostedReviewPushTarget,
    fallbackGitHubPRNumber,
    hasHostedReviewLink,
    hasResolvableReviewPushTargetLink,
    hostedReviewStateForActions,
    isHostedReviewStateLoading,
    linkedAzureDevOpsPR,
    linkedBitbucketPR,
    linkedGitHubPR,
    linkedGitLabMR,
    linkedGongfengMR,
    linkedGiteaPR,
    remoteStatusForActions
  }
}

export type SourceControlLinkedReviews = ReturnType<typeof useSourceControlLinkedReviews>
