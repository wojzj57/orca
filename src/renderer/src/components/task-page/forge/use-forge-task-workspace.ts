import { useCallback } from 'react'
import { toast } from 'sonner'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { gongfengReviewLink } from '../../../../../shared/gongfeng/gongfeng-review-binding'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { projectHostSetupProjectionFromRepos } from '../../../../../shared/project/host-setup/project-host-setup-projection'
import { buildTaskSourceContextFromRepo } from '../../../../../shared/work-items/task-source-context'
import type { ForgeTask, ForgeTaskProvider } from '../../../../../shared/work-items/forge-task'
import { getWorkspaceAttachments } from '../../../../../shared/workspace-attachments/workspace-attachments'
import { getWorkspaceReferenceIdentity } from '../../../../../shared/workspace-attachments/workspace-reference-identity'
import { getWorkspaceSourceName } from '../../../../../shared/new-workspace/workspace-source'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { LinkedWorkItemSummary } from '@/lib/workspace/creation/new-workspace'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import type { ForgeComposerStartPoint } from '@/components/new-workspace/composer/composer-modal-data'
import {
  getForgeReviewRepositoryPath,
  resolveForgeReviewStartPointForRepo
} from '@/lib/source-control/review/forge-review-start-point'

function taskNumber(item: ForgeTask): number | null {
  const number = Number(item.number)
  return /^\d+$/.test(item.number) && Number.isSafeInteger(number) && number > 0 ? number : null
}

function taskType(provider: ForgeTaskProvider, item: ForgeTask): 'issue' | 'pr' | 'mr' {
  return item.kind === 'issue' ? 'issue' : provider === 'cnb' ? 'pr' : 'mr'
}

export function useForgeTaskWorkspace(
  model: Pick<TaskPageComposerActionsModel, 'openModal'>,
  provider: ForgeTaskProvider
) {
  const findAttached = useCallback(
    (repo: Repo, item: ForgeTask): Worktree | null => {
      const number = taskNumber(item)
      if (number === null) {
        return null
      }
      const ownerHostId = getRepoExecutionHostId(repo)
      const type = taskType(provider, item)
      const reference = getWorkspaceReferenceIdentity({ provider, type, number, url: item.url })
      return (
        useAppStore
          .getState()
          .allWorktrees()
          .find((worktree) => {
            if (worktree.isArchived || worktree.repoId !== repo.id) {
              return false
            }
            if (worktree.hostId && worktree.hostId !== ownerHostId) {
              return false
            }
            return getWorkspaceAttachments(worktree).some(
              (attachment) =>
                attachment.provider === provider &&
                attachment.type === type &&
                attachment.number === number &&
                (!attachment.gongfengReview?.globalId ||
                  !item.gongfengReview?.globalId ||
                  attachment.gongfengReview.globalId === item.gongfengReview.globalId) &&
                (attachment.url
                  ? attachment.url === item.url ||
                    getWorkspaceReferenceIdentity(attachment) === reference
                  : provider === 'gongfeng' && type === 'mr') &&
                (!attachment.taskSourceContext ||
                  attachment.taskSourceContext.hostId === ownerHostId) &&
                (!attachment.repoId || attachment.repoId === repo.id)
            )
          }) ?? null
      )
    },
    [provider]
  )

  const open = useCallback((worktree: Worktree): void => {
    if (
      !activateAndRevealWorktree(worktree.id, {
        navigationIntent: 'user-open',
        ...(worktree.hostId ? { executionHostId: worktree.hostId } : {})
      })
    ) {
      toast.error(
        translate('forgeTasks.errors.openAttached', 'Unable to open the attached workspace.')
      )
    }
  }, [])

  const start = useCallback(
    async (
      repo: Repo,
      item: ForgeTask,
      options: { reuseExisting?: boolean } = {}
    ): Promise<void> => {
      const number = taskNumber(item)
      if (number === null) {
        toast.error(
          translate('forgeTasks.errors.unsupportedId', 'This task has an unsupported identifier.')
        )
        return
      }
      const attached = options.reuseExisting === false ? null : findAttached(repo, item)
      if (attached) {
        open(attached)
        return
      }
      const hostId = getRepoExecutionHostId(repo)
      const target = ipcOrRuntimeTargetForHostId(hostId)
      if (!target) {
        toast.error(
          translate(
            'forgeTasks.errors.hostUnavailable',
            'The project host is unavailable. Refresh the project and retry.'
          )
        )
        return
      }
      const registeredPath = getForgeReviewRepositoryPath(repo, provider)
      if (!registeredPath) {
        toast.error(
          translate(
            'forgeTasks.errors.repoUnavailable',
            'The project repository is unavailable. Refresh the project and retry.'
          )
        )
        return
      }
      const linkedWorkItem: LinkedWorkItemSummary = {
        provider,
        type: taskType(provider, item),
        number,
        title: item.title,
        url: item.url,
        repoId: repo.id
      }
      const projection = projectHostSetupProjectionFromRepos([repo])
      const project = projection.projects[0]
      const setup = projection.setups[0]
      const taskSourceContext = buildTaskSourceContextFromRepo({
        provider,
        projectId: setup?.projectId ?? project?.id ?? repo.id,
        repo,
        projectHostSetupId: setup?.id,
        providerIdentity:
          provider === 'cnb'
            ? { provider, repositoryPath: registeredPath }
            : { provider, projectPath: registeredPath }
      })
      let startPoint: ForgeComposerStartPoint | undefined
      if (item.kind === 'review') {
        const gongfengBinding = item.gongfengReview
        if (
          provider === 'gongfeng' &&
          (!gongfengBinding?.projectId ||
            !gongfengBinding.globalId ||
            gongfengBinding.iid !== number ||
            gongfengBinding.projectPath !== registeredPath ||
            gongfengReviewLink(item.url)?.projectPath !== gongfengBinding.projectPath)
        ) {
          toast.error(
            translate(
              'forgeTasks.errors.reviewIdentityIncomplete',
              'The review identity is incomplete. Refresh the task and retry.'
            )
          )
          return
        }
        if (!item.sourceBranch || !item.sourceCloneUrl || !item.sourceSha) {
          toast.error(
            translate(
              'forgeTasks.errors.reviewSourceIncomplete',
              'The review source is incomplete. Refresh the task and retry.'
            )
          )
          return
        }
        const request = {
          provider,
          reviewNumber: item.number,
          sourceBranch: item.sourceBranch,
          sourceCloneUrl: item.sourceCloneUrl,
          sourceSha: item.sourceSha,
          targetBranch: item.targetBranch
        }
        try {
          startPoint = {
            ...(await resolveForgeReviewStartPointForRepo(repo, registeredPath, request)),
            request,
            repositoryPath: registeredPath,
            repoId: repo.id,
            hostId,
            reviewUrl: item.url,
            reviewNumber: number,
            ...(provider === 'gongfeng' && item.gongfengReview
              ? { gongfengReview: item.gongfengReview }
              : {})
          }
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : translate('forgeTasks.errors.prepareReview', 'Unable to prepare the review source.')
          )
          return
        }
      }
      model.openModal('new-workspace-composer', {
        linkedWorkItem,
        taskSourceContext,
        prefilledName: getWorkspaceSourceName(linkedWorkItem).seedName,
        initialRepoId: repo.id,
        enableIssueAutomation: item.kind === 'issue',
        initialForgeReviewStartPoint: startPoint,
        telemetrySource: 'sidebar'
      })
    },
    [findAttached, model, open, provider]
  )

  return { findAttached, start, open }
}
