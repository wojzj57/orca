import type { ForgeComposerStartPoint } from '@/components/new-workspace/composer/composer-modal-data'
import { translate } from '@/i18n/i18n'
import { resolveForgeReviewStartPointForRepo } from '@/lib/source-control/review/forge-review-start-point'
import type { LinkedWorkItemSummary } from '@/lib/workspace/creation/new-workspace'
import { settleComposerSubmit } from '@/lib/workspace/creation/composer-submit-cancellation'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  buildTaskSourceContextFromRepo,
  type TaskSourceContext,
  type WorkspaceRunContext
} from '../../../../../shared/work-items/task-source-context'
import type { SmartSourceSelection } from '../linked-work-items/source-selection-decisions'
import type { buildQuickCreationRequest } from './quick-creation-request'

type QuickCreationSource = Pick<
  Parameters<typeof buildQuickCreationRequest>[0],
  | 'baseBranch'
  | 'compareBaseRef'
  | 'pushTarget'
  | 'branchNameOverride'
  | 'branchIntent'
  | 'taskSourceContext'
  | 'linkedWorkItem'
  | 'linkedGongfengMR'
>

export async function prepareReviewLinkedWorkspaceSource({
  source,
  initialSelection,
  currentSelection,
  isCancelled,
  repo,
  runContext
}: {
  source: QuickCreationSource
  initialSelection?: ForgeComposerStartPoint
  currentSelection: () => SmartSourceSelection | null
  isCancelled: () => boolean
  repo: Repo | undefined
  runContext?: WorkspaceRunContext | null
}): Promise<QuickCreationSource | null> {
  const selection = currentSelection()
  if (selection?.kind === 'forge-review') {
    const settled = await settleComposerSubmit(
      resolveForgeReviewCreationSource({
        selection: selection.startPoint,
        linkedItem: source.linkedWorkItem,
        baseBranch: source.baseBranch,
        repo,
        taskSource: source.taskSourceContext,
        runContext
      }),
      () => isCancelled() || selection !== currentSelection()
    )
    if (settled.status === 'cancelled') {
      return null
    }
    const review = settled.value
    if (review) {
      return {
        ...source,
        baseBranch: review.startPoint.baseBranch,
        compareBaseRef: review.startPoint.compareBaseRef,
        pushTarget: review.startPoint.pushTarget,
        linkedWorkItem: review.linkedItem,
        taskSourceContext: review.linkedTaskSource,
        linkedGongfengMR: review.gongfengReview,
        ...(review.resetCheckoutSelection
          ? {
              branchNameOverride: review.startPoint.branchNameOverride,
              branchIntent: undefined
            }
          : {})
      }
    }
  }
  return initialSelection && source.pushTarget === initialSelection.pushTarget
    ? { ...source, pushTarget: undefined }
    : source
}

async function resolveForgeReviewCreationSource({
  selection,
  linkedItem,
  baseBranch,
  repo,
  taskSource,
  runContext
}: {
  selection: ForgeComposerStartPoint
  linkedItem?: LinkedWorkItemSummary | null
  baseBranch?: string
  repo: Repo | undefined
  taskSource: TaskSourceContext | null
  runContext?: WorkspaceRunContext | null
}) {
  if (
    !linkedItem ||
    linkedItem.provider !== selection.request.provider ||
    linkedItem.type !== (selection.request.provider === 'cnb' ? 'pr' : 'mr') ||
    linkedItem.number !== selection.reviewNumber ||
    linkedItem.url !== selection.reviewUrl ||
    (baseBranch !== undefined && baseBranch !== selection.baseBranch)
  ) {
    return null
  }
  if (!repo) {
    throw new Error(
      translate(
        'forgeTasks.errors.repoUnavailable',
        'The project repository is unavailable. Refresh the project and retry.'
      )
    )
  }
  const hostChanged =
    selection.repoId !== repo.id || selection.hostId !== getRepoExecutionHostId(repo)
  const startPoint = hostChanged
    ? await resolveForgeReviewStartPointForRepo(repo, selection.repositoryPath, selection.request)
    : selection
  const { provider } = selection.request
  const linkedTaskSource =
    hostChanged || (runContext && runContext.projectHostSetupId !== taskSource?.projectHostSetupId)
      ? buildTaskSourceContextFromRepo({
          provider,
          projectId: runContext?.projectId ?? taskSource?.projectId ?? repo.id,
          projectHostSetupId: runContext?.projectHostSetupId,
          providerIdentity:
            provider === 'cnb'
              ? { provider, repositoryPath: selection.repositoryPath }
              : { provider, projectPath: selection.repositoryPath },
          repo
        })
      : taskSource
  return {
    startPoint,
    linkedItem: { ...linkedItem, repoId: repo.id },
    linkedTaskSource,
    gongfengReview: selection.gongfengReview,
    resetCheckoutSelection: hostChanged || baseBranch === undefined
  }
}
