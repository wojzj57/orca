import { gongfengReviewLookupErrorText } from '../../checks-panel/review-data/gongfeng-review-error'
import { ChevronRight, ExternalLink, GitMerge } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { SpinnerFrame } from '@/components/ui/LoadingSpinner'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PRCheckDetail,
  PRCheckRunDetails
} from '../../../../../../shared/github/checks/check-types'
import {
  CHECK_COLOR,
  CHECK_ICON,
  prStateColor,
  PullRequestIcon
} from '../../checks-panel/presentation/check-presentation'
import { GongfengReviewChecks } from '../../checks-panel/review-data/gongfeng-review-checks'
import {
  gongfengMrStateLabel,
  type GongfengChecksOutcome
} from '../../checks-panel/presentation/gongfeng-status'
import { ChecksList } from '../../checks-panel/presentation/checks-list'
import type { ParentPrChecksRow } from './parent-pr-checks-row-types'

type FolderWorkspacePrChecksRowProps = {
  manualRefreshGeneration: number
  row: ParentPrChecksRow
  onSummary: (key: string, outcome: GongfengChecksOutcome | null) => void
  expanded: boolean
  onToggle: () => void
  onLoadCheckDetails: (check: PRCheckDetail) => Promise<PRCheckRunDetails | null>
}

export function FolderWorkspacePrChecksRow({
  manualRefreshGeneration,
  row,
  onSummary,
  expanded,
  onToggle,
  onLoadCheckDetails
}: FolderWorkspacePrChecksRowProps): React.JSX.Element {
  const t = useTranslate()
  const mergeRequest = row.provider === 'gitlab' || row.provider === 'gongfeng'
  const ReviewIcon = mergeRequest ? GitMerge : PullRequestIcon
  const StatusIcon = CHECK_ICON[row.checkTone] ?? CHECK_ICON.neutral
  const showStatusIcon = row.checkTone !== 'neutral'
  const animateStatusIcon = row.checkTone === 'pending'
  const reviewProviderLabel = mergeRequest ? 'MR' : 'PR'
  const toggleDetailsLabel = mergeRequest
    ? expanded
      ? t('gongfeng.folder.hide', 'Hide {{name}} MR check details', {
          name: row.worktree.displayName
        })
      : t('gongfeng.folder.show', 'Show {{name}} MR check details', {
          name: row.worktree.displayName
        })
    : expanded
      ? t(
          'auto.components.rightSidebar.FolderWorkspacePrChecksPanel.hideDetails',
          'Hide {{value0}} PR check details',
          { value0: row.worktree.displayName }
        )
      : t(
          'auto.components.rightSidebar.FolderWorkspacePrChecksPanel.showDetails',
          'Show {{value0}} PR check details',
          { value0: row.worktree.displayName }
        )
  const openExternalLabel = t(
    'auto.components.rightSidebar.FolderWorkspacePrChecksPanel.openReviewExternally',
    'Open {{value0}} externally',
    { value0: reviewProviderLabel }
  )
  return (
    <div
      className={cn(
        'group rounded-md border border-transparent',
        expanded ? 'border-border bg-card' : 'hover:bg-accent'
      )}
    >
      <div
        role="button"
        tabIndex={0}
        className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') {
            return
          }
          event.preventDefault()
          if (!event.repeat) {
            onToggle()
          }
        }}
        aria-expanded={expanded}
        aria-label={toggleDetailsLabel}
      >
        <ReviewIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <PrChecksRowHeader row={row} />
          <div className="mt-1 truncate text-[12px] text-foreground/90">{row.title}</div>
          <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            {showStatusIcon && animateStatusIcon ? (
              <SpinnerFrame>
                <StatusIcon className={cn('block size-3', CHECK_COLOR[row.checkTone])} />
              </SpinnerFrame>
            ) : showStatusIcon ? (
              <StatusIcon className={cn('size-3 shrink-0', CHECK_COLOR[row.checkTone])} />
            ) : null}
            <span className="truncate">
              {row.gongfengError && !expanded
                ? gongfengReviewLookupErrorText(row.gongfengError, t)
                : row.provider === 'gongfeng' && row.status === 'noReview'
                  ? t('gongfeng.status.noMr', 'No merge request for this branch.')
                  : row.summary}
            </span>
            {row.repo ? <span className="shrink-0">· {row.repo.displayName}</span> : null}
            {row.branch ? <span className="truncate">· {row.branch}</span> : null}
          </div>
          {row.detailNames.length > 0 ? (
            <div className="mt-1 truncate text-[11px] text-muted-foreground">
              {row.detailNames.join(', ')}
            </div>
          ) : null}
        </div>
        {row.reviewUrl ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="rounded p-1 text-muted-foreground opacity-80 hover:bg-accent hover:text-foreground group-hover:opacity-100"
                aria-label={openExternalLabel}
                onClick={(event) => {
                  event.stopPropagation()
                  openAppHttpLink(row.reviewUrl!, { event })
                }}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <ExternalLink className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left">{openExternalLabel}</TooltipContent>
          </Tooltip>
        ) : null}
        <ChevronRight
          className={cn(
            'mt-1 size-3 shrink-0 text-muted-foreground transition-transform',
            expanded && 'rotate-90'
          )}
        />
      </div>
      {expanded ? (
        <div className="border-t border-border empty:hidden">
          {row.provider === 'gongfeng' ? (
            row.gongfengReview && row.repo ? (
              <GongfengReviewChecks
                summaryKey={row.gongfengCheckKey}
                onSummary={onSummary}
                review={row.gongfengReview}
                repo={row.repo}
                worktree={row.worktree}
                refreshing={row.isRefreshing}
                manualRefreshGeneration={manualRefreshGeneration}
              />
            ) : (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {row.gongfengError
                  ? gongfengReviewLookupErrorText(row.gongfengError, t)
                  : row.status === 'noReview'
                    ? t('gongfeng.status.noMr', 'No merge request for this branch.')
                    : t('gongfeng.checks.unresolvedMR', 'Merge request details are unavailable.')}
              </p>
            )
          ) : (
            <ChecksList
              checks={row.checks}
              checksRead={row.checksRead}
              checksError={row.checksError}
              showInlineDetails={row.provider !== 'cnb'}
              checksLoading={row.isRefreshing}
              checkDetailsContextKey={row.refreshIdentity}
              onLoadCheckDetails={onLoadCheckDetails}
              githubRepository={row.githubRepository ?? null}
              worktreeId={row.worktree.id}
              detailsStickySurface="card"
            />
          )}

        </div>
      ) : null}
    </div>
  )
}

function PrChecksRowHeader({ row }: { row: ParentPrChecksRow }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="truncate text-[13px] font-medium text-foreground">
        {row.worktree.displayName}
      </span>
      {row.reviewLabel ? (
        <span className="inline-flex shrink-0 items-center rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {row.reviewLabel}
        </span>
      ) : null}
      {row.reviewState ? (
        <span
          className={cn(
            'shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide',
            prStateColor(row.reviewState)
          )}
        >
          {row.provider === 'gongfeng' ? gongfengMrStateLabel(row.reviewState, t) : row.reviewState}
        </span>
      ) : null}
    </div>
  )
}
