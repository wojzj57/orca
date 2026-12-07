import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { getWorktreeAttachmentLabel } from '@/lib/workspace/display/worktree-attachment-label'
import { mapWithConcurrency } from '../../../../../shared/concurrency/map-with-concurrency'
import type {
  ForgeTaskAction,
  ForgeTaskKind,
  ForgeTaskProvider
} from '../../../../../shared/work-items/forge-task'
import { PaginationBar } from '../PaginationBar'
import { PR_CHECKS_EAGER_PREFETCH_LIMIT } from '../task-page-source-context'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import { useTaskSearchDebouncedApply } from '../use-task-search-debounced-apply'
import { ForgeTaskDetail } from './TaskDetail'
import { ForgeTaskFilters } from './TaskFilters'
import { ForgeTaskListEmpty, ForgeTaskListNotices, taskError } from './TaskListState'
import {
  ForgeTaskAssigneesCell,
  ForgeTaskChecksCell,
  ForgeTaskIssueStateCell,
  ForgeTaskMergeCell,
  ForgeTaskReviewersCell
} from './TaskManagementCells'
import { ForgeTaskRow } from './TaskRow'
import { ForgeTaskTable } from './TaskTable'
import {
  forgeTaskErrorCode,
  forgeTaskRowKey,
  useForgeTaskList,
  type ForgeTaskRowItem
} from './use-forge-task-list'
import { taskWithDetail, useForgeTaskReads } from './use-forge-task-reads'
import { useForgeTaskSources } from './use-forge-task-sources'
import { useForgeTaskWorkspace } from './use-forge-task-workspace'
import { forgeTaskViewQuery, readForgeTaskQuery } from './forge-task-query'


type ForgeTaskRowStart = {
  row: ForgeTaskRowItem
  reuseExisting: boolean
  start: ReturnType<typeof useForgeTaskWorkspace>['start']
  startInProgress: { current: boolean }
  setStarting: (key: string | null) => void
  t: ReturnType<typeof useTranslate>
}

async function startForgeTaskRow({
  row,
  reuseExisting,
  start,
  startInProgress,
  setStarting,
  t
}: ForgeTaskRowStart): Promise<void> {
  startInProgress.current = true
  setStarting(forgeTaskRowKey(row))
  try {
    const fresh =
      row.item.kind === 'review'
        ? await row.source.readDetail(row.item, undefined, false, true)
        : undefined
    await start(row.source.repo, taskWithDetail(row.item, fresh), { reuseExisting })
  } catch (error) {
    toast.error(t('forgeTasks.errors.start', 'Could not start a workspace for this task.'), {
      description: taskError(t, forgeTaskErrorCode(error))
    })
  } finally {
    startInProgress.current = false
    setStarting(null)
  }
}

type ForgeTaskRowUpdate = {
  row: ForgeTaskRowItem
  key: string
  intent: ForgeTaskAction
  writes: { current: Set<string> }
  setUpdating: (keys: ReadonlySet<string>) => void
  refresh: () => void
  t: ReturnType<typeof useTranslate>
}

async function updateForgeTaskRow({
  row,
  key,
  intent,
  writes,
  setUpdating,
  refresh,
  t
}: ForgeTaskRowUpdate): Promise<void> {
  writes.current.add(key)
  setUpdating(new Set(writes.current))
  try {
    await row.source.update(row.item, intent)
    refresh()
  } catch (error) {
    const reason = taskError(t, forgeTaskErrorCode(error))
    toast.error(t('forgeTasks.errors.update', 'Could not update the task.'), {
      description: reason
    })
    throw new Error(reason)
  } finally {
    writes.current.delete(key)
    setUpdating(new Set(writes.current))
  }
}

export function ForgeTaskPage({
  model,
  provider
}: {
  model: TaskPageComposerActionsModel
  provider: ForgeTaskProvider
}): React.JSX.Element {
  const t = useTranslate()
  const [kind, setKind] = useState<ForgeTaskKind>(
    model.activeGithubTaskKind === 'prs' ? 'review' : 'issue'
  )
  const [query, setQuery] = useState(() => forgeTaskViewQuery(kind))
  const [appliedQuery, setAppliedQuery] = useState(query)
  const [page, setPage] = useState(0)
  const [openDetail, setOpenDetail] = useState<{
    row: ForgeTaskRowItem
    tab: 'overview' | 'checks'
  } | null>(null)
  const [updating, setUpdating] = useState<ReadonlySet<string>>(() => new Set())
  const writes = useRef(new Set<string>())
  const pageScrollRef = useRef<HTMLDivElement>(null)
  const [starting, setStarting] = useState<string | null>(null)
  const startInProgress = useRef(false)

  useTaskSearchDebouncedApply(query, true, setAppliedQuery)
  const { activeKind, state, searchText, cnbFilters, unsupportedQualifiers, pageSearch } = useMemo(
    () => readForgeTaskQuery(appliedQuery, kind, provider),
    [appliedQuery, kind, provider]
  )
  const { sources, unresolved } = useForgeTaskSources(model, provider, cnbFilters)
  const list = useForgeTaskList(
    sources,
    activeKind,
    state,
    JSON.stringify([appliedQuery, cnbFilters ?? null])
  )
  const { summary, detail, checks } = useForgeTaskReads(list.requestKey)
  const workspace = useForgeTaskWorkspace(model, provider)
  const currentPage = list.pages[page] && (list.endPage === null || page < list.endPage) ? page : 0
  const loadedPages = Math.max(1, list.pages.filter((slot) => slot !== null).length)
  const availablePages = Math.max(
    loadedPages,
    currentPage + 1 + Number(list.hasMoreAt(currentPage))
  )
  const totalPages = list.endPage === null ? availablePages : Math.min(availablePages, list.endPage)
  const rowsAt = list.rowsAt
  const displayed = useMemo(
    () =>
      rowsAt(currentPage).filter(({ item }) => {
        const content = `${item.title} #${item.number}`.toLocaleLowerCase()
        const localTokens =
          provider === 'cnb' && activeKind === 'issue'
            ? searchText.filter((token) => /^#?\d+$/.test(token))
            : searchText
        return localTokens.every((token) => content.includes(token.toLocaleLowerCase()))
      }),
    [activeKind, currentPage, provider, rowsAt, searchText]
  )
  const focused =
    openDetail && sources.some(({ key }) => key === openDetail.row.source.key) ? openDetail : null
  const detailRow =
    focused &&
    (list.rows.find((row) => forgeTaskRowKey(row) === forgeTaskRowKey(focused.row)) ?? focused.row)
  const readSummary = summary.load
  const readDetail = detail.load
  const readChecks = checks.load

  useEffect(() => {
    if (activeKind !== 'review') {
      return
    }
    let active = true
    void mapWithConcurrency(displayed.slice(0, PR_CHECKS_EAGER_PREFETCH_LIMIT), 3, async (row) => {
      if (!active) {
        return
      }
      const data = await readSummary(row)
      if (active) {
        await readChecks({ ...row, item: taskWithDetail(row.item, data) })
      }
    })
    return () => {
      active = false
    }
  }, [activeKind, displayed, readChecks, readSummary])

  useEffect(() => {
    if (detailRow) {
      void readDetail(detailRow)
    }
  }, [detailRow, readDetail])

  useEffect(() => {
    if (!focused) {
      return
    }
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !hasVisibleOverlay() &&
        target instanceof HTMLElement &&
        (target === document.body || target.closest('[data-task-page]')) &&
        !target.matches('input, textarea, select, [contenteditable="true"]')
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        setOpenDetail(null)
      }
    }
    addAppKeyListener('keydown', onKey, { first: true })
    return () => removeAppKeyListener('keydown', onKey)
  }, [focused])

  function changeQuery(value: string, immediate = false): void {
    setQuery(value)
    setPage(0)
    if (immediate) {
      setAppliedQuery(value)
    }
  }

  function openRow(row: ForgeTaskRowItem, tab: 'overview' | 'checks' = 'overview'): void {
    setOpenDetail({ row, tab })
    if (tab === 'checks') {
      void readChecks(row, true)
    }
  }

  function startRow(row: ForgeTaskRowItem, reuseExisting = true): Promise<void> {
    if (startInProgress.current) {
      return Promise.resolve()
    }
    return startForgeTaskRow({
      row,
      reuseExisting,
      start: workspace.start,
      startInProgress,
      setStarting,
      t
    })
  }

  function updateRow(row: ForgeTaskRowItem, intent: ForgeTaskAction): Promise<void> {
    const key = forgeTaskRowKey(row)
    if (writes.current.has(key)) {
      return Promise.resolve()
    }
    return updateForgeTaskRow({
      row,
      key,
      intent,
      writes,
      setUpdating,
      refresh: () => list.refresh(false),
      t
    })
  }

  async function changePage(next: number): Promise<void> {
    if (!list.isNavigable(next) && !(await list.loadPage(next))) {
      return
    }
    setPage(next)
    if (pageScrollRef.current) {
      pageScrollRef.current.scrollTop = 0
    }
  }

  function management(row: ForgeTaskRowItem) {
    const { item, source } = row
    const pending = updating.has(forgeTaskRowKey(row))
    const onUpdate = (action: ForgeTaskAction) => updateRow(row, action)
    const onSearchPeople =
      source.searchPeople && ((value: string) => source.searchPeople!(item, value))
    if (item.kind === 'issue') {
      return {
        assignees: (
          <ForgeTaskAssigneesCell
            item={item}
            pending={pending}
            onUpdate={onUpdate}
            onSearchPeople={onSearchPeople}
          />
        ),
        status: <ForgeTaskIssueStateCell item={item} pending={pending} onUpdate={onUpdate} />
      }
    }
    const checkRead = checks.result(row)
    return {
      reviewers: (
        <ForgeTaskReviewersCell
          item={item}
          pending={pending}
          onUpdate={onUpdate}
          onSearchPeople={onSearchPeople}
        />
      ),
      checks: (
        <ForgeTaskChecksCell
          checks={checkRead && ('data' in checkRead ? checkRead.data : null)}
          onOpen={() => openRow(row, 'checks')}
        />
      ),
      merge: <ForgeTaskMergeCell item={item} />
    }
  }

  const body = (() => {
    if (detailRow && focused) {
      const result = detail.result(detailRow)
      const data = result && 'data' in result ? result.data : undefined
      const row = { ...detailRow, item: taskWithDetail(detailRow.item, data) }
      const checkRead = checks.result(row)
      const attached = workspace.findAttached(row.source.repo, row.item)
      return (
        <ForgeTaskDetail
          key={forgeTaskRowKey(row)}
          item={row.item}
          detail={data}
          checks={checkRead && ('data' in checkRead ? checkRead.data : null)}
          initialTab={focused.tab}
          loading={!result}
          error={result && 'error' in result ? taskError(t, result.error) : null}
          onBack={() => setOpenDetail(null)}
          onStart={() => void startRow(row)}
          onOpenWorkspace={attached ? () => workspace.open(attached) : undefined}
          starting={starting === forgeTaskRowKey(row)}
          onOpenExternal={() => openAppHttpLink(row.item.url)}
          onLoadChecks={() => void readChecks(row)}
          onUpdate={(action) => updateRow(row, action)}
          onSearchPeople={
            row.source.searchPeople && ((value) => row.source.searchPeople!(row.item, value))
          }
          pending={updating.has(forgeTaskRowKey(row))}
        />
      )
    }

    const providerName = provider === 'cnb' ? 'CNB' : t('gongfengTasks.name', 'Gongfeng')
    return (
      <ForgeTaskTable
        kind={activeKind}
        dataTaskListScroll={provider}
        scrollRef={pageScrollRef}
        loading={list.loading}
        notices={
          <>
            {unsupportedQualifiers.length > 0 && (
              <div
                role="status"
                className="rail-page-row-gutter border-b border-border/50 bg-muted/40 py-3 text-sm text-muted-foreground"
              >
                {t(
                  'forgeTasks.query.unsupported',
                  'Unsupported filters for this provider: {{filters}}',
                  {
                    filters: unsupportedQualifiers.join(', ')
                  }
                )}
              </div>
            )}
            {pageSearch && (
              <div
                role="status"
                className="rail-page-row-gutter border-b border-border/50 bg-muted/40 py-3 text-sm text-muted-foreground"
              >
                {t('forgeTasks.query.pageSearch', 'Text search checks only the loaded page.')}
              </div>
            )}
            <ForgeTaskListNotices
              providerName={providerName}
              unresolved={unresolved}
              errors={list.errors}
              pending={list.pending}
              onRetry={(key) => void list.retry(key)}
            />
          </>
        }
        empty={
          !list.loading && displayed.length === 0 && list.errors.length === 0 ? (
            <ForgeTaskListEmpty
              providerName={providerName}
              hasSources={sources.length > 0}
              searchMore={list.hasMoreAt(currentPage) && searchText.length > 0}
            />
          ) : undefined
        }
        pagination={
          totalPages > 1 ? (
            <PaginationBar
              currentPage={currentPage}
              totalPages={totalPages}
              loadingTarget={list.loadingTargetPage}
              disabled={list.pending}
              onPageChange={(next) => void changePage(next)}
            />
          ) : undefined
        }
      >
        {displayed.map((original) => {
          const read = summary.result(original)
          const row = {
            ...original,
            item: taskWithDetail(original.item, read && 'data' in read ? read.data : undefined)
          }
          const key = forgeTaskRowKey(row)
          const attached = workspace.findAttached(row.source.repo, row.item)
          return (
            <ForgeTaskRow
              key={key}
              item={row.item}
              repo={row.source.repo}
              showRepoBadge={model.selectedRepos.length > 1}
              attachedWorkspaceLabel={attached ? getWorktreeAttachmentLabel(attached) : undefined}
              reviewLabel={provider === 'cnb' ? 'PR' : 'MR'}
              reviewNumberPrefix={provider === 'cnb' ? '#' : '!'}
              onOpen={() => openRow(row)}
              onStart={() => void startRow(row)}
              onOpenWorkspace={attached ? () => workspace.open(attached) : undefined}
              onStartNewWorkspace={() => void startRow(row, false)}
              management={management(row)}
              starting={starting === key}
            />
          )
        })}
      </ForgeTaskTable>
    )
  })()

  return (
    <RailPage>
      {!focused && (
        <ForgeTaskFilters
          model={model}
          provider={provider}
          kind={activeKind}
          state={state}
          query={query}
          loading={list.pending}
          onKind={(next) => {
            setKind(next)
            changeQuery(forgeTaskViewQuery(next), true)
          }}
          onState={(next) => changeQuery(forgeTaskViewQuery(activeKind, next, query), true)}
          onQuery={changeQuery}
          onRefresh={() => {
            setPage(0)
            list.refresh()
          }}
        />
      )}
      <RailPageBody>{body}</RailPageBody>
    </RailPage>
  )
}
