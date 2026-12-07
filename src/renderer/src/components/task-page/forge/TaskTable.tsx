import { Children } from 'react'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { ForgeTaskKind } from '../../../../../shared/work-items/forge-task'
import {
  GITHUB_PR_TASK_GRID_CLASS,
  GITHUB_TASK_GRID_CLASS,
  GITHUB_TASK_HEADER_SURFACE_CLASS,
  GITHUB_TASK_STICKY_ID_CELL_CLASS,
  GITHUB_TASK_STICKY_ID_HEADER_CLASS,
  GITHUB_TASK_STICKY_TITLE_CELL_CLASS,
  GITHUB_TASK_STICKY_TITLE_HEADER_CLASS
} from '../task-page-source-context'

export function ForgeTaskTableHeader({ kind }: { kind: ForgeTaskKind }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      className={cn(
        'sticky top-0 z-40 grid h-8 gap-3 border-b border-border/50 rail-page-row-gutter text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground [&>span]:flex [&>span]:items-center',
        GITHUB_TASK_HEADER_SURFACE_CLASS,
        kind === 'review' ? GITHUB_PR_TASK_GRID_CLASS : GITHUB_TASK_GRID_CLASS
      )}
    >
      <span className={GITHUB_TASK_STICKY_ID_HEADER_CLASS}>
        {t('auto.components.TaskPage.eb10c32872', 'ID')}
      </span>
      <span className={GITHUB_TASK_STICKY_TITLE_HEADER_CLASS}>
        {t('auto.components.TaskPage.5eccb3c841', 'Title / Context')}
      </span>
      {kind === 'issue' ? (
        <span>{t('auto.components.TaskPage.8aba10579d', 'Assignees')}</span>
      ) : (
        <>
          <span>{t('auto.components.TaskPage.f6fa3c97d0', 'Reviewers')}</span>
          <span>{t('auto.components.TaskPage.a7396b05c6', 'Checks')}</span>
          <span>{t('auto.components.TaskPage.443f7dd928', 'Merge')}</span>
        </>
      )}
      {kind === 'issue' ? <span>{t('auto.components.TaskPage.154b0fa623', 'Status')}</span> : null}
      <span>{t('auto.components.TaskPage.f362667d55', 'Updated')}</span>
      <span />
    </div>
  )
}

export function ForgeTaskTableSkeleton({ kind }: { kind: ForgeTaskKind }): React.JSX.Element {
  const gridClass = kind === 'review' ? GITHUB_PR_TASK_GRID_CLASS : GITHUB_TASK_GRID_CLASS
  return (
    <div className="divide-y divide-border/40">
      {Array.from({ length: 12 }).map((_, index) => (
        <div
          key={index}
          className={cn('grid min-h-12 gap-3 rail-page-row-gutter py-2.5', gridClass)}
        >
          <div className={GITHUB_TASK_STICKY_ID_CELL_CLASS}>
            <div className="h-6 w-16 animate-pulse rounded-md bg-muted/70" />
          </div>
          <div className={GITHUB_TASK_STICKY_TITLE_CELL_CLASS}>
            <div className="h-3.5 w-3/5 animate-pulse rounded bg-muted/70" />
            <div className="mt-1.5 h-3 w-2/5 animate-pulse rounded bg-muted/60" />
          </div>
          {kind === 'issue' ? (
            <div className="flex items-center">
              <div className="h-3 w-24 animate-pulse rounded bg-muted/60" />
            </div>
          ) : (
            Array.from({ length: 3 }).map((_, cell) => (
              <div key={cell} className="flex items-center">
                <div className="h-5 w-20 animate-pulse rounded-full bg-muted/70" />
              </div>
            ))
          )}
          {kind === 'issue' ? (
            <div className="flex items-center">
              <div className="h-5 w-14 animate-pulse rounded-full bg-muted/70" />
            </div>
          ) : null}
          <div className="flex items-center">
            <div className="h-3 w-20 animate-pulse rounded bg-muted/60" />
          </div>
          <div className="flex items-center justify-start lg:justify-end">
            <div className="h-7 w-16 animate-pulse rounded-md bg-muted/70" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function ForgeTaskTable({
  kind,
  dataTaskListScroll,
  notices,
  loading,
  empty,
  children,
  pagination,
  scrollRef,
  onScroll
}: {
  kind: ForgeTaskKind
  dataTaskListScroll: 'cnb' | 'gongfeng'
  notices?: React.ReactNode
  loading?: boolean
  empty?: React.ReactNode
  children?: React.ReactNode
  pagination?: React.ReactNode
  scrollRef?: React.Ref<HTMLDivElement>
  onScroll?: React.UIEventHandler<HTMLElement>
}): React.JSX.Element {
  return (
    <div className="@container flex min-h-0 min-w-0 max-h-full flex-col overflow-hidden bg-background">
      <RailPageScroll
        containerGutter
        ref={scrollRef}
        data-task-list-scroll={dataTaskListScroll}
        className="min-h-0 flex-initial overflow-auto scrollbar-sleek scrollbar-sleek-lg"
        onScroll={onScroll}
      >
        <ForgeTaskTableHeader kind={kind} />
        {notices}
        {loading ? (
          <ForgeTaskTableSkeleton kind={kind} />
        ) : Children.count(children) > 0 ? (
          children
        ) : (
          empty
        )}
      </RailPageScroll>
      {pagination ? (
        <div className="flex-none border-t border-border/50 bg-background">{pagination}</div>
      ) : null}
    </div>
  )
}
