import { useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  ExternalLink,
  GitMerge,
  Loader2,
  Minus
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type {
  ForgeTask,
  ForgeTaskAction,
  ForgeTaskCheck,
  ForgeTaskPerson
} from '../../../../../shared/work-items/forge-task'
import { ForgeTaskPeopleCell } from './TaskPeopleCell'

type UpdateProps = {
  item: ForgeTask
  pending?: boolean
  onUpdate: (action: ForgeTaskAction) => Promise<void>
}

type PeopleProps = UpdateProps & {
  onSearchPeople?: (query: string) => Promise<ForgeTaskPerson[]>
}

export function ForgeTaskAssigneesCell(props: PeopleProps): React.JSX.Element {
  return <ForgeTaskPeopleCell {...props} personRole="assignee" />
}

export function ForgeTaskReviewersCell(props: PeopleProps): React.JSX.Element {
  return <ForgeTaskPeopleCell {...props} personRole="reviewer" />
}

export function ForgeTaskIssueStateCell({
  item,
  pending = false,
  onUpdate
}: UpdateProps): React.JSX.Element {
  const t = useTranslate()
  const [error, setError] = useState<string | null>(null)
  const [updating, setUpdating] = useState(false)
  const stateLabel =
    item.state === 'open'
      ? t('forgeTasks.state.open', 'Open')
      : t('forgeTasks.state.closed', 'Closed')
  const chip = (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium',
        item.state === 'open'
          ? 'border-status-success-border bg-status-success-background text-status-success'
          : 'border-border/60 bg-muted/40 text-muted-foreground'
      )}
    >
      <span className="truncate">{stateLabel}</span>
      {item.actions?.issueState && <ChevronDown className="size-3" />}
    </span>
  )
  if (!item.actions?.issueState) {
    return chip
  }

  const nextState = item.state === 'open' ? 'closed' : 'open'
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={pending || updating}
          aria-label={t('auto.components.taskPage.forge.changeIssueState', 'Change issue status')}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {chip}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <DropdownMenuItem
          disabled={pending || updating}
          onSelect={() => {
            setUpdating(true)
            setError(null)
            void onUpdate({ kind: 'issue-state', state: nextState })
              .catch((reason: unknown) =>
                setError(reason instanceof Error ? reason.message : String(reason))
              )
              .finally(() => setUpdating(false))
          }}
        >
          {nextState === 'open'
            ? t('auto.components.taskPage.forge.reopenIssue', 'Reopen issue')
            : t('auto.components.taskPage.forge.closeIssue', 'Close issue')}
        </DropdownMenuItem>
        {error && (
          <p role="alert" className="px-2 py-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ForgeTaskChecksCell({
  checks,
  loading = false,
  onOpen
}: {
  checks?: ForgeTaskCheck[] | null
  loading?: boolean
  onOpen?: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const failures = checks?.filter((check) => check.state === 'failed').length ?? 0
  const pending = checks?.filter((check) => check.state === 'pending').length ?? 0
  const passed = checks?.filter((check) => check.state === 'passed').length ?? 0
  const unresolved =
    checks?.filter((check) => check.state === 'unknown' || check.state === 'skipped').length ?? 0
  const outcome =
    failures > 0 ? 'failed' : pending > 0 ? 'pending' : passed > 0 ? 'passed' : 'unknown'
  const Icon = loading
    ? Loader2
    : outcome === 'failed'
      ? AlertCircle
      : outcome === 'pending'
        ? Clock3
        : outcome === 'passed'
          ? CheckCircle2
          : Minus
  const label = loading
    ? t('forgeTasks.loading', 'Loading…')
    : checks === undefined
      ? t('auto.components.TaskPage.a7396b05c6', 'Checks')
      : checks === null
        ? t('auto.components.taskPage.forge.checksUnavailable', 'Checks unavailable')
        : failures > 0
          ? t('auto.components.pr-check-counts.failingChip', '{{value0}} failing', {
              value0: failures
            })
          : pending > 0
            ? t('auto.components.pr-check-counts.pendingChip', '{{value0}} pending', {
                value0: pending
              })
            : checks.length === 0
              ? t('auto.components.pr-check-counts.noChecks', 'No checks found')
              : unresolved > 0
                ? t('auto.components.pr-check-counts.unresolvedChip', '{{value0}} unresolved', {
                    value0: unresolved
                  })
                : t(
                    'auto.components.pr-check-counts.passingSummary',
                    '{{value0}} of {{value1}} checks passing',
                    { value0: passed, value1: checks.length }
                  )

  const pill = (
    <span className="inline-flex max-w-full items-center gap-1">
      <Icon className={cn('size-3', loading && 'animate-spin')} />
      <span className="truncate">{label}</span>
    </span>
  )
  const pillClass = cn(
    'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium',
    outcome === 'failed'
      ? 'border-destructive/30 bg-destructive/10 text-destructive'
      : outcome === 'pending'
        ? 'border-status-warning-border bg-status-warning-background text-status-warning-foreground'
        : outcome === 'passed'
          ? 'border-status-success-border bg-status-success-background text-status-success'
          : 'border-border/60 bg-background/70 text-muted-foreground'
  )
  if (!onOpen) {
    return <span className={pillClass}>{pill}</span>
  }
  return (
    <button
      type="button"
      disabled={checks === null}
      aria-label={`${label} · ${t('auto.components.taskPage.forge.openChecks', 'Open checks')}`}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      onKeyDown={(event) => event.stopPropagation()}
      className={cn(
        pillClass,
        'transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      )}
    >
      {pill}
    </button>
  )
}

export function ForgeTaskMergeCell({ item }: { item: ForgeTask }): React.JSX.Element {
  const t = useTranslate()
  if (item.state !== 'open') {
    return (
      <span className="truncate text-xs text-muted-foreground" title={item.mergeBlockedReason}>
        {item.state === 'merged'
          ? t('auto.components.taskPage.forge.merged', 'Merged')
          : item.state === 'draft'
            ? t('auto.components.TaskPage.054bf695cc', 'Draft')
            : t('forgeTasks.state.closed', 'Closed')}
      </span>
    )
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-2xs text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <GitMerge className="size-3" />
          {t('auto.components.TaskPage.443f7dd928', 'Merge')}
          <ChevronDown className="size-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <p className="max-w-64 px-2 py-1.5 text-xs text-muted-foreground">
          {item.mergeBlockedReason ||
            t(
              'auto.components.taskPage.forge.mergeInBrowserReason',
              'Confirm the current source commit on the provider before merging.'
            )}
        </p>
        <DropdownMenuItem
          disabled={!/^https?:\/\//i.test(item.url)}
          onSelect={() => openAppHttpLink(item.url)}
        >
          <ExternalLink className="size-3.5" />
          {t(
            'auto.components.taskPage.forge.mergeOnProvider',
            'Open merge request on the provider'
          )}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
