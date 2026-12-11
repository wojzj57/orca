import { useCallback } from 'react'
import { refreshHostedReviewCard } from '@/store/slices/hosted-review/hosted-review-card-refresh'
import { resolveCreatedHostedReviewLink } from '../../source-control/review/source-control-created-review-link'
import type { CreatedHostedReview } from '../../source-control/review/hosted-review-creation-state'
import type { ChecksPanelControllerState } from '../panel/use-checks-panel-controller-state'
import type { ChecksPanelContextState } from '../review-state/use-checks-panel-context-state'
import type { ChecksPanelPollingState } from '../refresh/use-checks-panel-polling'
import type { ChecksPanelCheckAndReviewActionsState } from './use-checks-panel-check-and-review-actions'
import type { CreatedReviewTarget } from '../../hosted-review/creation/created-review-foreground'
import { linkCreatedGongfengReview } from '../../hosted-review/creation/link-created-gongfeng-review'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

export type ChecksPanelCreatedReviewInput = Pick<
  ChecksPanelControllerState,
  'fetchHostedReviewForBranch' | 'updateWorktreeMeta'
> &
  Pick<
    ChecksPanelContextState,
    | 'fallbackGitHubPRNumber'
    | 'linkedAzureDevOpsPR'
    | 'linkedBitbucketPR'
    | 'linkedGiteaPR'
    | 'linkedGitLabMR'
    | 'linkedPR'
  > &
  Pick<ChecksPanelPollingState, 'fetchGitLabDetails'> &
  Pick<ChecksPanelCheckAndReviewActionsState, 'refreshLinkedGitHubPullRequest'>

export function useChecksPanelCreatedReview(model: ChecksPanelCreatedReviewInput) {
  const {
    fallbackGitHubPRNumber,
    fetchGitLabDetails,
    fetchHostedReviewForBranch,
    linkedAzureDevOpsPR,
    linkedBitbucketPR,
    linkedGiteaPR,
    linkedGitLabMR,
    linkedPR,
    refreshLinkedGitHubPullRequest,
    updateWorktreeMeta
  } = model
  return useCallback(
    async (
      result: CreatedHostedReview,
      target: CreatedReviewTarget,
      panelShowsReview: () => boolean,
      options?: { openAfterCreate?: boolean; existing?: boolean }
    ): Promise<void> => {
      if (result.provider === 'gongfeng') {
        return linkCreatedGongfengReview(target, result, {
          updateWorktreeMeta,
          fetchHostedReviewForBranch,
          existing: options?.existing,
          isForeground: panelShowsReview,
          onForeground: () => {
            if (options?.openAfterCreate) {
              openAppHttpLink(result.url, { worktreeId: target.worktreeId })
            }
          }
        })
      }
      if (!target.isCurrent()) {
        return
      }
      try {
        const createdLink = resolveCreatedHostedReviewLink(
          result.provider,
          result.number,
          result.url,
          result.gongfeng
        )
        if (result.provider !== 'unsupported') {
          await updateWorktreeMeta(target.worktreeId, createdLink.worktree, {
            executionHostId: target.executionHostId,
            shouldApply: target.shouldApply
          })
          if (!target.isCurrent()) {
            return
          }
        }
        const linkedReviewNumbers = {
          linkedGitHubPR: linkedPR,
          fallbackGitHubPR: fallbackGitHubPRNumber,
          linkedGitLabMR,
          linkedBitbucketPR,
          linkedAzureDevOpsPR,
          linkedGiteaPR,
          ...createdLink.lookup
        }
        if (result.provider !== 'github') {
          const refreshedReview = await refreshHostedReviewCard(fetchHostedReviewForBranch, {
            repoPath: target.repoPath,
            repoId: target.repoId,
            branch: target.branch,
            repoOwnerExecutionHostId: target.executionHostId,
            ...linkedReviewNumbers
          })
          if (result.provider !== 'gitlab' || !panelShowsReview()) {
            return
          }
          const refreshedGitLabReview =
            refreshedReview?.provider === 'gitlab' ? refreshedReview : null
          await fetchGitLabDetails({
            mrNumberOverride: result.number,
            headShaOverride: refreshedGitLabReview?.headSha,
            projectRefOverride: refreshedGitLabReview?.gitlabProject,
            commitAsCurrent: true
          })
          return
        }
        if (panelShowsReview()) {
          await refreshLinkedGitHubPullRequest(result.number)
        }
      } catch {
        // The success toast keeps the hosted URL available; Checks can be refreshed manually.
      }
    },
    [
      fallbackGitHubPRNumber,
      fetchGitLabDetails,
      fetchHostedReviewForBranch,
      linkedAzureDevOpsPR,
      linkedBitbucketPR,
      linkedGiteaPR,
      linkedGitLabMR,
      linkedPR,
      refreshLinkedGitHubPullRequest,
      updateWorktreeMeta
    ]
  )
}
