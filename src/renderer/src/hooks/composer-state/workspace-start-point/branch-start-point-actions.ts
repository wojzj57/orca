import { linkedReviewNote } from '@/lib/workspace/creation/linked-review-note'
import type { ComposerGroups } from '../composer-groups'
import { useCallback } from 'react'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { GitPushTarget } from '../../../../../shared/worktree/types'
import { resolveGitHubWorkItemIdentity } from '../../../../../shared/new-workspace/github-work-item-identity'
import type { GitLabWorkItem } from '../../../../../shared/gitlab/gitlab-types'
import { translate } from '@/i18n/i18n'

export function useBranchStartPointActions(
  groups: Pick<
    ComposerGroups,
    | 'initialTargetState'
    | 'runtimeTargetSelection'
    | 'sourceContextState'
    | 'workspaceIdentityState'
    | 'asyncComposerState'
    | 'targetChangeActions'
  >
) {
  const { setProjectError, setSelectedProjectGroupId } = groups.initialTargetState
    [
      handleRepoChange,
      isProjectGroupTarget,
      selectedRepo,
      setProjectError,
      setSelectedProjectGroupId
    ]
  )

  return {
    showProjectRequiredError,
    handleBaseBranchChange,
    handleBaseBranchPrSelect,
    handleBaseBranchMrSelect,
    selectAddedProjectRepo
  }
}
