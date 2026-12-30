import { CircleDot, FolderKanban, GitPullRequest, GitPullRequestDraft } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import RepoBadgeLabel from '@/components/repo/RepoBadgeLabel'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TaskPageGitHubWorkItemStateBadge } from '../github/listing/task-page-github-work-item-status-badge'
import { getTaskPageGitHubPRIconTone } from '../github/listing/task-page-github-work-item-status'
import type { Repo } from '#shared/repository/repo-types'
import type { ForgeTask } from '#shared/work-items/forge-task'
import {
  GITHUB_PR_TASK_GRID_CLASS,
  GITHUB_TASK_GRID_CLASS,
  GITHUB_TASK_STICKY_ID_CELL_CLASS,
  GITHUB_TASK_STICKY_TITLE_CELL_CLASS
} from '../task-page-source-context'
import { TaskRowActions } from './TaskRowActions'
import { RelativeTimeLabel } from '@/components/relative-time-label'

export type ForgeTaskRowManagement = {
  assignees?: React.ReactNode
  status?: React.ReactNode
  reviewers?: React.ReactNode
  checks?: React.ReactNode
  merge?: React.ReactNode
}

export function ForgeTaskRow({
  item,
  repo,
  showRepoBadge,
  attachedWorkspaceLabel,
  reviewLabel = 'PR',
  reviewNumberPrefix = '#',
  onOpen,
  onStart,
  onOpenWorkspace,
  onStartNewWorkspace,
  management,
  starting
}: {
  item: ForgeTask
  repo: Repo
  showRepoBadge: boolean
  attachedWorkspaceLabel?: string | null
  reviewLabel?: 'PR' | 'MR'
  reviewNumberPrefix?: '#' | '!'
  onOpen: () => void
  onStart?: () => void
  onOpenWorkspace?: () => void
  onStartNewWorkspace?: () => void
  management: ForgeTaskRowManagement
  starting?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const isReview = item.kind === 'review'
  const isDraft = isReview && item.state === 'draft'
  const statusItem = { type: isReview ? ('pr' as const) : ('issue' as const), state: item.state }
  const updatedAt =
    item.updatedAt && !Number.isNaN(Date.parse(item.updatedAt)) ? item.updatedAt : null

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen()
        }
      }}
      className={cn(
        'group/github-task-row grid min-h-12 cursor-pointer gap-3 rail-page-row-gutter py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        isReview ? GITHUB_PR_TASK_GRID_CLASS : GITHUB_TASK_GRID_CLASS
      )}
    >
      <div className={GITHUB_TASK_STICKY_ID_CELL_CLASS}>
        <span
          className="inline-flex items-center gap-1 rounded-md border border-border/40 px-1.5 py-0.5 text-muted-foreground"
          aria-label={
            isReview
              ? `${reviewLabel} ${reviewNumberPrefix}${item.number}`
              : t('auto.components.TaskPage.issueNumber', 'Issue #{{number}}', {
                  number: item.number
                })
          }
        >
          {isReview ? (
            isDraft ? (
              <GitPullRequestDraft
                className={cn('size-3', getTaskPageGitHubPRIconTone(statusItem))}
                aria-hidden="true"
              />
            ) : (
              <GitPullRequest
                className={cn('size-3', getTaskPageGitHubPRIconTone(statusItem))}
                aria-hidden="true"
              />
            )
          ) : (
            <CircleDot className="size-3" aria-hidden="true" />
          )}
          <span className="font-mono text-[11px] font-normal">
            {isReview ? reviewNumberPrefix : '#'}
            {item.number}
          </span>
        </span>
      </div>

      <div className={GITHUB_TASK_STICKY_TITLE_CELL_CLASS}>
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-[13px] font-medium text-foreground">{item.title}</h3>
          {isReview && item.state !== 'open' && item.state !== 'draft' ? (
            <TaskPageGitHubWorkItemStateBadge item={statusItem} className="shrink-0 px-1.5 py-0" />
          ) : null}
          {showRepoBadge ? (
            <RepoBadgeLabel
              name={repo.displayName}
              color={repo.badgeColor}
              repo={repo}
              className="shrink-0 text-[11px] text-muted-foreground"
            />
          ) : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-muted-foreground">
          <span>{item.author ?? t('auto.components.TaskPage.6430594b18', 'unknown author')}</span>
          {!showRepoBadge ? <span>{repo.displayName}</span> : null}
          {isDraft ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{t('auto.components.TaskPage.054bf695cc', 'Draft')}</span>
            </>
          ) : null}
          {attachedWorkspaceLabel ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <FolderKanban className="size-3 shrink-0" />
              <span className="truncate">{attachedWorkspaceLabel}</span>
            </span>
          ) : null}
          {item.labels?.slice(0, 3).map((label) => (
            <span
              key={label}
              className="rounded-full border border-border/40 bg-muted/30 px-1.5 py-0 text-[10px] text-muted-foreground"
            >
              {label}
            </span>
          ))}
        </div>
      </div>

      {isReview ? (
        <>
          <div
            className="flex min-w-0 items-center"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {management.reviewers ?? '-'}
          </div>
          <div
            className="flex min-w-0 items-center"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {management.checks ?? '-'}
          </div>
          <div
            className="flex min-w-0 items-center"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {management.merge ?? '-'}
          </div>
        </>
      ) : (
        <>
          <div
            className="min-w-0 flex items-center text-xs text-muted-foreground"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {management.assignees ?? '-'}
          </div>
          <div
            className="flex items-center"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {management.status ?? '-'}
          </div>
        </>
      )}

      {updatedAt ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="flex items-center text-[11px] text-muted-foreground">
              <RelativeTimeLabel at={updatedAt} />
            </div>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {new Date(updatedAt).toLocaleString(intlLocale)}
          </TooltipContent>
        </Tooltip>
      ) : (
        <span className="flex items-center text-[11px] text-muted-foreground">-</span>
      )}

      <TaskRowActions
        kind={item.kind}
        url={item.url}
        onStart={onStart}
        onOpenWorkspace={onOpenWorkspace}
        onStartNewWorkspace={onStartNewWorkspace}
        starting={starting}
      />
    </div>
  )
}
