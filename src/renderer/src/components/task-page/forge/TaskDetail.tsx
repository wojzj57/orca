import { useEffect, useState } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ExternalLink,
  GitPullRequest,
  CircleDot,
  Loader2
} from 'lucide-react'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type {
  ForgeTask,
  ForgeTaskAction,
  ForgeTaskCheck,
  ForgeTaskDetail as ForgeTaskDetailData,
  ForgeTaskPerson
} from '../../../../../shared/work-items/forge-task'
import {
  ForgeTaskAssigneesCell,
  ForgeTaskChecksCell,
  ForgeTaskIssueStateCell,
  ForgeTaskMergeCell,
  ForgeTaskReviewersCell
} from './TaskManagementCells'

type TaskDetailProps = {
  item: ForgeTask
  detail?: ForgeTaskDetailData | null
  checks?: ForgeTaskCheck[] | null
  loading?: boolean
  error?: string | null
  initialTab?: 'overview' | 'checks'
  starting?: boolean
  canStart?: boolean
  pending?: boolean
  onBack: () => void
  onStart: () => void
  onOpenWorkspace?: () => void
  onOpenExternal?: () => void
  onLoadChecks?: () => void
  onUpdate: (action: ForgeTaskAction) => Promise<void>
  onSearchPeople?: (query: string) => Promise<ForgeTaskPerson[]>
}

export function ForgeTaskDetail({
  item,
  detail,
  checks,
  loading = false,
  error,
  initialTab = 'overview',
  starting = false,
  canStart = true,
  pending = false,
  onBack,
  onStart,
  onOpenWorkspace,
  onOpenExternal,
  onLoadChecks,
  onUpdate,
  onSearchPeople
}: TaskDetailProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [tab, setTab] = useState<'overview' | 'checks'>(initialTab)
  const displayItem = detail?.item ?? item
  const checksLoading = checks === undefined
  useEffect(() => setTab(initialTab), [initialTab, item.id])
  useEffect(() => {
    if (tab === 'checks' && checksLoading) {
      onLoadChecks?.()
    }
  }, [tab, checksLoading, onLoadChecks])

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background" data-forge-task-detail="">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border/60 px-(--rail-page-gutter) text-[13px] text-muted-foreground">
        <Button
          type="button"
          variant="ghost"
          size="icon-toolbar"
          className="-ml-1.5"
          aria-label={t('auto.components.taskPage.forge.backToTasks', 'Back to tasks')}
          onClick={onBack}
        >
          <ChevronLeft className="size-4" />
        </Button>
        {displayItem.kind === 'review' ? (
          <GitPullRequest className="size-3.5" />
        ) : (
          <CircleDot className="size-3.5" />
        )}
        <span className="font-mono">#{displayItem.number}</span>
        <span className="min-w-0 flex-1" />
        <Button
          type="button"
          variant="outline"
          size="toolbar"
          aria-label={t('auto.components.taskPage.forge.openInBrowser', 'Open in browser')}
          onClick={onOpenExternal ?? (() => openAppHttpLink(displayItem.url))}
        >
          <ExternalLink className="size-3.5" />
          <span className="@max-lg:hidden">
            {t('auto.components.taskPage.forge.browser', 'Browser')}
          </span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="toolbar"
          disabled={starting || (!onOpenWorkspace && !canStart)}
          onClick={onOpenWorkspace ?? onStart}
        >
          {starting ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <ArrowRight className="size-3.5" />
          )}
          {onOpenWorkspace
            ? t('forgeTasks.state.open', 'Open')
            : t('auto.components.TaskPage.7d08e8be0f', 'Start')}
        </Button>
      </div>
      <div className="flex h-10.5 shrink-0 items-stretch gap-6 border-b border-border px-(--rail-page-gutter) text-sm">
        <button
          type="button"
          aria-current={tab === 'overview' ? 'page' : undefined}
          className={
            tab === 'overview'
              ? 'border-b-2 border-foreground text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          }
          onClick={() => setTab('overview')}
        >
          {t('auto.components.taskPage.forge.overview', 'Overview')}
        </button>
        {displayItem.kind === 'review' && (
          <button
            type="button"
            aria-current={tab === 'checks' ? 'page' : undefined}
            className={
              tab === 'checks'
                ? 'border-b-2 border-foreground text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }
            onClick={() => setTab('checks')}
          >
            {t('auto.components.TaskPage.a7396b05c6', 'Checks')}
          </button>
        )}
      </div>
      <RailPageScroll
        containerGutter
        className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek scrollbar-sleek-lg"
      >
        {tab === 'overview' ? (
          <div className="mx-auto max-w-5xl px-(--rail-page-gutter) py-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-semibold leading-tight text-foreground">
                  {displayItem.title}
                </h1>
                <p className="mt-2 text-xs text-muted-foreground">
                  {displayItem.author && `${displayItem.author} · `}
                  {displayItem.sourceBranch && displayItem.targetBranch
                    ? `${displayItem.sourceBranch} → ${displayItem.targetBranch}`
                    : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {displayItem.kind === 'review' ? (
                  <>
                    <ForgeTaskReviewersCell
                      item={displayItem}
                      pending={pending}
                      onUpdate={onUpdate}
                      onSearchPeople={onSearchPeople}
                    />
                    <ForgeTaskMergeCell item={displayItem} />
                  </>
                ) : (
                  <>
                    <ForgeTaskAssigneesCell
                      item={displayItem}
                      pending={pending}
                      onUpdate={onUpdate}
                      onSearchPeople={onSearchPeople}
                    />
                    <ForgeTaskIssueStateCell
                      item={displayItem}
                      pending={pending}
                      onUpdate={onUpdate}
                    />
                  </>
                )}
              </div>
            </div>
            {error && (
              <p role="alert" className="mt-6 border-b border-border py-3 text-sm text-destructive">
                {error}
              </p>
            )}
            {loading && !detail ? (
              <p className="mt-8 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {t('forgeTasks.loading', 'Loading…')}
              </p>
            ) : error && !detail ? null : (
              <>
                <section className="mt-8 border-t border-border/60 pt-6">
                  <h2 className="mb-3 text-sm font-semibold">
                    {t('auto.components.taskPage.forge.description', 'Description')}
                  </h2>
                  {detail?.body ? (
                    <CommentMarkdown content={detail.body} variant="document" className="text-sm" />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {t('auto.components.taskPage.forge.noDescription', 'No description')}
                    </p>
                  )}
                </section>
                <section className="mt-8 border-t border-border/60 pt-6">
                  <h2 className="mb-3 text-sm font-semibold">
                    {t('auto.components.taskPage.forge.discussion', 'Discussion')}
                  </h2>
                  {detail?.comments && detail.comments.length > 0 ? (
                    <div className="divide-y divide-border/60">
                      {detail.comments.map((comment) => (
                        <article key={comment.id} className="py-4 first:pt-0">
                          <div className="mb-2 flex gap-3 text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">
                              {comment.author ||
                                t('auto.components.TaskPage.6430594b18', 'unknown author')}
                            </span>
                            {comment.createdAt && (
                              <time dateTime={comment.createdAt}>
                                {new Date(comment.createdAt).toLocaleString(intlLocale)}
                              </time>
                            )}
                          </div>
                          <CommentMarkdown
                            content={comment.body}
                            variant="document"
                            className="text-sm"
                          />
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {detail?.comments
                        ? t('auto.components.taskPage.forge.noComments', 'No comments')
                        : t(
                            'auto.components.taskPage.forge.discussionUnavailable',
                            'Discussion unavailable'
                          )}
                    </p>
                  )}
                </section>
              </>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-5xl px-(--rail-page-gutter) py-6">
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-lg font-semibold">
                {t('auto.components.TaskPage.a7396b05c6', 'Checks')}
              </h1>
              <ForgeTaskChecksCell checks={checks} loading={checksLoading} />
            </div>
            {checksLoading ? (
              <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {t('forgeTasks.loading', 'Loading…')}
              </p>
            ) : checks === null ? (
              <p className="mt-6 text-sm text-muted-foreground">
                {t('auto.components.taskPage.forge.checksUnavailable', 'Checks unavailable')}
              </p>
            ) : checks?.length === 0 ? (
              <p className="mt-6 text-sm text-muted-foreground">
                {t('auto.components.pr-check-counts.noChecks', 'No checks found')}
              </p>
            ) : (
              <div className="mt-6 divide-y divide-border/60 border-y border-border/60">
                {checks?.map((check) => (
                  <div
                    key={check.id}
                    className="flex min-h-12 items-center justify-between gap-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{check.name}</div>
                      <div className="text-xs text-muted-foreground">{check.state}</div>
                    </div>
                    {check.url && (
                      <Button
                        variant="ghost"
                        size="icon-toolbar"
                        aria-label={t('auto.components.taskPage.forge.openCheck', 'Open check')}
                        onClick={() => openAppHttpLink(check.url!)}
                      >
                        <ExternalLink className="size-3.5" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </RailPageScroll>
    </div>
  )
}
