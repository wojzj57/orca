import { useMemo } from 'react'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'
import { getTaskPageRepoSourceContext } from '../../../../lib/work-items/task-repo-source-context'
import type { TaskPageComposerActionsModel } from '../../use-task-page-composer-actions'
import {
  buildGithubWorkItemWorkspaceAttachmentIndex,
  findGithubWorkItemWorkspaceAttachment
} from '@/lib/work-items/github/github-work-item-workspace-attachment'
import { getWorktreeAttachmentLabel } from '@/lib/workspace/display/worktree-attachment-label'
import { formatPRDelta } from '../../task-page-pr-delta-summary'
import {
  isTaskPageGitHubDraftPR,
  getTaskPageGitHubPRIconTone
} from '@/components/task-page/github/listing/task-page-github-work-item-status'
import { GitPullRequestDraft, GitPullRequest, CircleDot, Files, FolderKanban } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { isRowActivationKey } from '@/lib/list-interaction/list-row-interaction'
import {
  GITHUB_TASK_STICKY_ID_CELL_CLASS,
  GITHUB_TASK_STICKY_TITLE_CELL_CLASS,
  formatRelativeTime
} from '../../task-page-source-context'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { TaskPageGitHubWorkItemStateBadge } from '@/components/task-page/github/listing/task-page-github-work-item-status-badge'
import { TaskPageGitHubBlockedBadge } from '@/components/task-page/github/listing/task-page-github-blocked-badge'
import { GitHubLabelChip } from '@/components/github/github-label-chip'
import { getGitHubLabelColor } from '../../../../../../shared/github/work-items/label-colors'
import RepoBadgeLabel from '@/components/repo/RepoBadgeLabel'
import { GHAssigneesCell } from './AssigneesCell'
import { PRReviewCell } from '../pull-requests/ReviewCell'
import { PRChecksCell } from '../pull-requests/ChecksCell'
import { PRMergeCell } from '../pull-requests/MergeCell'
import { GHStatusCell } from '../issue-status/StatusCell'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem
} from '@/components/ui/dropdown-menu'
import { ButtonGroup } from '@/components/ui/button-group'
import { Button } from '@/components/ui/button'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useNowSnapshot } from '@/lib/window-activity/use-now'

function TaskPageGitHubUpdatedLabel({ updatedAt }: { updatedAt: string }): React.JSX.Element {
  // The shared clock can trail a just-fetched item, so read the real time on each tick.
  const label = useNowSnapshot(60_000, () => formatRelativeTime(updatedAt))
  return <>{label}</>
}

export function TaskPageGitHubRows({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const {
    repos,
    allWorktrees,
    selectedRepos,
    openGitHubDetailPage,
    githubWorkItemMutation,
    filteredWorkItems,
    showGitHubTaskSkeletons,
    showPRManagementColumns,
    githubTaskGridClass,
    ensurePRChecksLoaded,
    handleUseWorkItem,
    handleOpenOrUseGitHubWorkItem
  } = model
  const indexAttachments = !showGitHubTaskSkeletons && filteredWorkItems.length > 1
  const attachmentIndex = useMemo(
    () => (indexAttachments ? buildGithubWorkItemWorkspaceAttachmentIndex(allWorktrees) : null),
    [allWorktrees, indexAttachments]
  )
  return (
    <div className="divide-y divide-border/40">
      {!showGitHubTaskSkeletons &&
        filteredWorkItems.map((item) => {
          const itemRepo = getWorkItemRepo(repos, item) ?? null
          const attachedWorkspace = findGithubWorkItemWorkspaceAttachment(
            attachmentIndex
              ? (attachmentIndex.get(`${item.type}:${item.number}`) ?? [])
              : allWorktrees,
            item.repoId,
            item.type,
            item.number,
            item.url
          )
          const attachedWorkspaceLabel = attachedWorkspace
            ? getWorktreeAttachmentLabel(attachedWorkspace)
            : null
          const prDelta = item.type === 'pr' ? formatPRDelta(item, t) : null
          const githubTaskIdPill = (
            <span
              // Avoid a pill fill that would stack with the row hover tint.
              className="inline-flex items-center gap-1 rounded-md border border-border/40 px-1.5 py-0.5 text-muted-foreground"
              aria-label={
                item.type === 'pr'
                  ? isTaskPageGitHubDraftPR(item)
                    ? t(
                        'auto.components.TaskPage.draftPullRequestNumber',
                        'Draft pull request #{{number}}',
                        { number: item.number }
                      )
                    : t('auto.components.TaskPage.pullRequestNumber', 'Pull request #{{number}}', {
                        number: item.number
                      })
                  : t('auto.components.TaskPage.issueNumber', 'Issue #{{number}}', {
                      number: item.number
                    })
              }
            >
              {item.type === 'pr' ? (
                isTaskPageGitHubDraftPR(item) ? (
                  <GitPullRequestDraft
                    className={cn('size-3', getTaskPageGitHubPRIconTone(item))}
                    aria-hidden="true"
                  />
                ) : (
                  <GitPullRequest
                    className={cn('size-3', getTaskPageGitHubPRIconTone(item))}
                    aria-hidden="true"
                  />
                )
              ) : (
                <CircleDot className="size-3" aria-hidden="true" />
              )}
              <span className="font-mono text-[11px] font-normal">#{item.number}</span>
            </span>
          )
          return (
            // Why: clickable div not a <button> — it nests buttons, and button-in-button is invalid HTML that breaks hydration.
            <div
              // Scope React keys by repo, host and item because twins and shared upstreams repeat item IDs.
              key={`${item.repoId}:${item.repoHostId ?? ''}:${item.id}`}
              role="button"
              tabIndex={0}
              onClick={() => openGitHubDetailPage(item)}
              onKeyDown={(event) => {
                if (isRowActivationKey(event)) {
                  event.preventDefault()
                  openGitHubDetailPage(item)
                }
              }}
              className={cn(
                // Match full-height sticky cells to the row surface/hover transition so columns do not flash separately.
                'group/github-task-row grid min-h-12 cursor-pointer gap-3 rail-page-row-gutter py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                githubTaskGridClass
              )}
            >
              <div className={GITHUB_TASK_STICKY_ID_CELL_CLASS}>
                {isTaskPageGitHubDraftPR(item) ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{githubTaskIdPill}</TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {t('auto.components.TaskPage.054bf695cc', 'Draft')}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  githubTaskIdPill
                )}
              </div>

              <div className={GITHUB_TASK_STICKY_TITLE_CELL_CLASS}>
                <div className="flex min-w-0 items-center gap-2">
                  <h3 className="truncate text-[13px] font-medium text-foreground">{item.title}</h3>
                  {item.type === 'pr' && item.state !== 'open' && item.state !== 'draft' ? (
                    <TaskPageGitHubWorkItemStateBadge
                      item={item}
                      className="shrink-0 px-1.5 py-0"
                    />
                  ) : null}
                  <TaskPageGitHubBlockedBadge item={item} />
                  {selectedRepos.length > 1 && itemRepo ? (
                    // Why: disambiguate rows in the merged multi-repo list; a single-repo view doesn't need it.
                    <RepoBadgeLabel
                      name={itemRepo.displayName}
                      color={itemRepo.badgeColor}
                      repo={itemRepo}
                      className="shrink-0 text-[11px] text-muted-foreground"
                    />
                  ) : null}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-muted-foreground">
                  <span>
                    {item.author ?? t('auto.components.TaskPage.6430594b18', 'unknown author')}
                  </span>
                  {selectedRepos.length === 1 && itemRepo ? (
                    <span>{itemRepo.displayName}</span>
                  ) : null}
                  {item.type === 'pr' && item.state === 'draft' ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{t('auto.components.TaskPage.054bf695cc', 'Draft')}</span>
                    </>
                  ) : null}
                  {prDelta ? (
                    <span className="inline-flex items-center gap-1">
                      <Files className="size-3" />
                      {prDelta}
                    </span>
                  ) : null}
                  {attachedWorkspaceLabel ? (
                    <span className="inline-flex min-w-0 items-center gap-1">
                      <FolderKanban className="size-3 shrink-0" />
                      <span className="truncate">{attachedWorkspaceLabel}</span>
                    </span>
                  ) : null}
                  {item.labels.slice(0, 3).map((label) => (
                    <GitHubLabelChip
                      key={label}
                      name={label}
                      color={getGitHubLabelColor(item.labelColors, label)}
                    />
                  ))}
                </div>
              </div>

              {!showPRManagementColumns ? (
                <div className="min-w-0 flex items-center text-xs text-muted-foreground">
                  <GHAssigneesCell
                    item={item}
                    repo={itemRepo ?? null}
                    sourceContext={getTaskPageRepoSourceContext(itemRepo, 'github')}
                    workItemMutation={githubWorkItemMutation}
                  />
                </div>
              ) : null}

              {showPRManagementColumns ? (
                <>
                  <div className="flex min-w-0 items-center">
                    <PRReviewCell
                      item={item}
                      repo={itemRepo ?? null}
                      sourceContext={getTaskPageRepoSourceContext(itemRepo, 'github')}
                      workItemMutation={githubWorkItemMutation}
                    />
                  </div>

                  <div className="flex min-w-0 items-center">
                    <PRChecksCell
                      item={item}
                      onOpen={() => openGitHubDetailPage(item, 'checks')}
                      onLoadChecks={ensurePRChecksLoaded}
                    />
                  </div>

                  <div className="flex min-w-0 items-center">
                    <PRMergeCell
                      item={item}
                      repo={itemRepo ?? null}
                      sourceContext={getTaskPageRepoSourceContext(itemRepo, 'github')}
                      workItemMutation={githubWorkItemMutation}
                    />
                  </div>
                </>
              ) : (
                <div className="flex items-center">
                  <GHStatusCell
                    item={item}
                    repo={itemRepo ?? null}
                    sourceContext={getTaskPageRepoSourceContext(itemRepo, 'github')}
                    workItemMutation={githubWorkItemMutation}
                  />
                </div>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center text-[11px] text-muted-foreground">
                    <TaskPageGitHubUpdatedLabel updatedAt={item.updatedAt} />
                  </div>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {new Date(item.updatedAt).toLocaleString(intlLocale)}
                </TooltipContent>
              </Tooltip>

              <TaskRowActions
                kind={item.type === 'pr' ? 'review' : 'issue'}
                url={item.url}
                onStart={() => handleOpenOrUseGitHubWorkItem(item)}
                onOpenWorkspace={
                  attachedWorkspace ? () => handleOpenOrUseGitHubWorkItem(item) : undefined
                }
                onStartNewWorkspace={attachedWorkspace ? () => handleUseWorkItem(item) : undefined}
                primaryAriaLabel={
                  attachedWorkspace
                    ? item.type === 'pr'
                      ? t('auto.components.TaskPage.67d881244c', 'Resume workspace attached to PR')
                      : t('auto.components.TaskPage.2193a99ec1', 'Open workspace attached to issue')
                    : item.type === 'pr'
                      ? t('auto.components.TaskPage.e4b29c5bcf', 'Start workspace from PR')
                      : t('auto.components.TaskPage.e104fa3d3d', 'Start workspace from issue')
                }
                moreAriaLabel={
                  item.type === 'pr'
                    ? t('auto.components.TaskPage.7deb9e59a5', 'More PR actions')
                    : t('auto.components.TaskPage.66ae7330f6', 'More actions')
                }
              />
            </div>
          )
        })}
    </div>
  )
}
