import { useCallback } from 'react'
import { appStoreActions } from '@/store/actions'
import { refreshHostedReviewCard } from '@/store/slices/hosted-review/hosted-review-card-refresh'
import { resolveCreatedHostedReviewLink } from '../../source-control/review/source-control-created-review-link'
import { forgetCreateReviewDraft } from '../../source-control/panel/worktree-operation-store'
import { matchesCreatedGitLabReview } from '../refresh/checks-panel-git-status-snapshot'
import type { CreatedHostedReview } from '../../source-control/review/hosted-review-creation-state'
import type { CreatedReviewTarget } from '../../hosted-review/creation/created-review-foreground'
import { linkCreatedGongfengReview } from '../../hosted-review/creation/link-created-gongfeng-review'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { ChecksPanelGroups } from '../panel/panel-groups'

export function useChecksPanelCreatedReview({
  review,
  polling,
  reviewActions
}: Pick<ChecksPanelGroups, 'review' | 'polling' | 'reviewActions'>) {
  const { fetchHostedReviewForBranch, updateWorktreeMeta } = appStoreActions

  const {
    fallbackGitHubPRNumber,
    linkedAzureDevOpsPR,
    linkedBitbucketPR,
    linkedGiteaPR,
    linkedGitLabMR,
    linkedPR
  } = review
  const { fetchGitLabDetails } = polling
  const { refreshLinkedGitHubPullRequest } = reviewActions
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
            commitAsCurrent: true,
            isRequestCurrent: () =>
              panel.mountedRef.current &&
              matchesCreatedGitLabReview(
                panel.panelContextKey,
                panel.panelContextKeyRef.current,
                result.number
              )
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
      operationStore,
      panel,
      refreshLinkedGitHubPullRequest,
      updateWorktreeMeta
    ]
  )
}
