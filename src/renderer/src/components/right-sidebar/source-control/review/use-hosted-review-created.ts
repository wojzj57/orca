import { useSourceControlScope } from '../panel/worktree-scope'
import {
  forgetCreateReviewDraft,
  type WorktreeOperationStore
} from '../panel/worktree-operation-store'
import { useCallback } from 'react'
import { toast } from 'sonner'
import {
  localizedHostedReviewCopy,
  resolveSupportedHostedReviewCopyProvider
} from '@/i18n/hosted-review-localized-copy'
import { translate } from '@/i18n/i18n'
import { resolveCreatedHostedReviewLink } from './source-control-created-review-link'
import type { SourceControlStoreActions } from '../listing/use-store-actions'
import type { SourceControlStatusRefresh } from '../sync/use-status-refresh'
import type { SourceControlLinkedReviews } from './use-linked-reviews'
import type {
  CreatedHostedReview,
  HostedReviewCreatedContext
} from './hosted-review-creation-state'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { linkCreatedGongfengReview } from '../../hosted-review/creation/link-created-gongfeng-review'

export function useSourceControlHostedReviewCreated({
  fallbackGitHubPRNumber,
  fetchHostedReviewForBranch,
  fetchPRForBranch,
  linkedAzureDevOpsPR,
  linkedBitbucketPR,
  linkedGitHubPR,
  linkedGitLabMR,
  linkedGongfengMR,
  linkedGiteaPR,
  operationStore,
  refreshActiveGitStatusAfterMutation,
  setRightSidebarOpen,
  setRightSidebarTab,
  updateWorktreeMeta
}: {
  fallbackGitHubPRNumber: SourceControlLinkedReviews['fallbackGitHubPRNumber']
  fetchHostedReviewForBranch: SourceControlStoreActions['fetchHostedReviewForBranch']
  fetchPRForBranch: SourceControlStoreActions['fetchPRForBranch']
  linkedAzureDevOpsPR: SourceControlLinkedReviews['linkedAzureDevOpsPR']
  linkedBitbucketPR: SourceControlLinkedReviews['linkedBitbucketPR']
  linkedGitHubPR: SourceControlLinkedReviews['linkedGitHubPR']
  linkedGitLabMR: SourceControlLinkedReviews['linkedGitLabMR']
  linkedGongfengMR: SourceControlLinkedReviews['linkedGongfengMR']
  linkedGiteaPR: SourceControlLinkedReviews['linkedGiteaPR']
  operationStore: WorktreeOperationStore
  refreshActiveGitStatusAfterMutation: SourceControlStatusRefresh['refreshActiveGitStatusAfterMutation']
  setRightSidebarOpen: SourceControlStoreActions['setRightSidebarOpen']
  setRightSidebarTab: SourceControlStoreActions['setRightSidebarTab']
  updateWorktreeMeta: SourceControlStoreActions['updateWorktreeMeta']
}) {
  const scope = useSourceControlScope()
  const checksTab = scope ? 'pr-checks' : 'checks'
  const handlePullRequestCreated = useCallback(
    async (
      result: CreatedHostedReview,
      { target, openChecks, openAfterCreate, existing }: HostedReviewCreatedContext
    ): Promise<void> => {
      const { repoPath, repoId, branch, worktreeId, executionHostId } = target
      const openInChecks = () => {
        setRightSidebarOpen(true)
        setRightSidebarTab(checksTab)
        if (openAfterCreate) {
          openAppHttpLink(result.url, { worktreeId })
        }
      }
      if (result.provider === 'gongfeng') {
        return linkCreatedGongfengReview(target, result, {
          updateWorktreeMeta,
          fetchHostedReviewForBranch,
          existing,
          isForeground: () => openChecks && target.isForeground('source-control'),
          onForeground: openInChecks
        })
      }
      if (!target.isCurrent()) {
        return
      }
      forgetCreateReviewDraft(operationStore, branch)
      const copy = localizedHostedReviewCopy(
        resolveSupportedHostedReviewCopyProvider(result.provider)
      )
      if (openChecks) {
        openInChecks()
      }
      try {
        const createdLink = resolveCreatedHostedReviewLink(
          result.provider,
          result.number,
          result.url,
          result.gongfeng
        )
        if (result.provider !== 'unsupported') {
          await updateWorktreeMeta(worktreeId, createdLink.worktree, {
            executionHostId,
            shouldApply: target.shouldApply
          })
          if (!target.isCurrent()) {
            return
          }
        }
        const linkedReviewNumbers = {
          linkedGitHubPR,
          fallbackGitHubPR: fallbackGitHubPRNumber,
          linkedGitLabMR,
          linkedBitbucketPR,
          linkedAzureDevOpsPR,
          linkedGongfengMR,
          linkedGiteaPR,
          ...createdLink.lookup
        }
        if (result.provider !== 'github') {
          await fetchHostedReviewForBranch(repoPath, branch, {
            force: true,
            repoId,
            repoOwnerExecutionHostId: executionHostId,
            ...linkedReviewNumbers
          })
          return
        }
        await Promise.all([
          fetchHostedReviewForBranch(repoPath, branch, {
            force: true,
            repoId,
            repoOwnerExecutionHostId: executionHostId,
            ...linkedReviewNumbers
          }),
          fetchPRForBranch(repoPath, branch, {
            force: true,
            repoId,
            repoOwnerExecutionHostId: executionHostId,
            worktreeId: worktreeId ?? undefined,
            linkedPRNumber: result.number,
            reason: 'post-push'
          })
        ])
      } catch {
        toast.warning(
          translate(
            'auto.components.right.sidebar.SourceControl.0453ca3a9a',
            '{{value0}} created, but Orca could not refresh it yet.',
            { value0: copy.titleLabel }
          ),
          {
            action: {
              label: translate(
                'auto.components.right.sidebar.SourceControl.812cb992ee',
                'Open on {{value0}}',
                { value0: copy.providerName }
              ),
              onClick: () => openAppHttpLink(result.url, { worktreeId })
            }
          }
        )
      }
    },
    [
      checksTab,
      fallbackGitHubPRNumber,
      fetchHostedReviewForBranch,
      fetchPRForBranch,
      linkedAzureDevOpsPR,
      linkedBitbucketPR,
      linkedGongfengMR,
      linkedGiteaPR,
      linkedGitHubPR,
      linkedGitLabMR,
      setRightSidebarOpen,
      setRightSidebarTab,
      operationStore,
      updateWorktreeMeta
    ]
  )

  const openHostedReviewInChecks = useCallback(() => {
    setRightSidebarOpen(true)
    setRightSidebarTab(checksTab)
  }, [checksTab, setRightSidebarOpen, setRightSidebarTab])

  const handleBranchChangedByPullRequestGeneration = useCallback(async (): Promise<void> => {
    // AI detail generation may rebase; refresh moved HEAD before the user submits.
    await refreshActiveGitStatusAfterMutation()
  }, [refreshActiveGitStatusAfterMutation])

  return {
    handleBranchChangedByPullRequestGeneration,
    handlePullRequestCreated,
    openHostedReviewInChecks
  }
}

export type SourceControlHostedReviewCreated = ReturnType<
  typeof useSourceControlHostedReviewCreated
>
