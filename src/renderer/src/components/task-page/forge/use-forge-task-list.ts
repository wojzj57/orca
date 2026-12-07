import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { mapSettledWithConcurrency } from '../../../../../shared/concurrency/map-with-concurrency'
import { getTaskPagePerRepoLimit } from '../../../../../shared/work-items/work-item-pagination'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type {
  ForgeTask,
  ForgeTaskAction,
  ForgeTaskCheck,
  ForgeTaskDetail,
  ForgeTaskKind,
  ForgeTaskPage,
  ForgeTaskPerson,
  ForgeTaskStateFilter
} from '../../../../../shared/work-items/forge-task'
import { useTaskPageQueryLifecycle } from '../use-task-page-query-lifecycle'
import {
  forgeRowsOnPage,
  forgeSourcePageIsCleanEnd,
  forgeSourcePageIsNavigable,
  replaceForgeSourcePage,
  type ForgeSourcePage
} from './forge-task-source-pages'

export const FORGE_TASK_PAGE_SIZE = 30

export type ForgeTaskSource = {
  key: string
  repo: Repo
  readPage: (
    kind: ForgeTaskKind,
    state: ForgeTaskStateFilter,
    page: number,
    pageSize: number,
    signal: AbortSignal,
    manual: boolean
  ) => Promise<ForgeTaskPage>
  readDetail: (
    item: ForgeTask,
    signal?: AbortSignal,
    includeComments?: boolean,
    includeSource?: boolean
  ) => Promise<ForgeTaskDetail>
  readChecks: (item: ForgeTask, signal?: AbortSignal) => Promise<ForgeTaskCheck[]>
  update: (item: ForgeTask, action: ForgeTaskAction) => Promise<unknown>
  searchPeople?: (item: ForgeTask, query: string) => Promise<ForgeTaskPerson[]>
}

type SourcePage = ForgeSourcePage<ForgeTaskSource, ForgeTask>
type PageSlot = SourcePage[]
type Snapshot = { key: string; pages: (PageSlot | null)[]; endPage: number | null }

export type ForgeTaskRowItem = { source: ForgeTaskSource; item: ForgeTask }

export function forgeTaskRowKey({ source, item }: ForgeTaskRowItem): string {
  return JSON.stringify([source.key, item.kind, item.id])
}

export function forgeTaskErrorCode(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return error.code
  }
  return 'unavailable'
}

const sourceKey = (source: ForgeTaskSource): string => source.key
const itemKey = (item: ForgeTask): string => `${item.kind}:${item.id}`
const compareTasks = (left: ForgeTask, right: ForgeTask): number =>
  (Date.parse(right.updatedAt ?? '') || 0) - (Date.parse(left.updatedAt ?? '') || 0)

export function useForgeTaskList(
  sources: ForgeTaskSource[],
  kind: ForgeTaskKind,
  state: ForgeTaskStateFilter,
  queryKey: string
) {
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const nextRevision = useRef(0)
  const manualRevision = useRef(0)
  const scope = JSON.stringify([kind, state, queryKey, sources.map(({ key }) => key)])
  const requestKey = JSON.stringify([scope, revision])
  const lifecycle = useTaskPageQueryLifecycle(requestKey)
  const pageSize = getTaskPagePerRepoLimit(
    sources.length,
    FORGE_TASK_PAGE_SIZE,
    FORGE_TASK_PAGE_SIZE
  )
  const active = snapshot?.key === requestKey ? snapshot.pages : null

  const loadPage = async (page: number, manual = true, onlySource?: string): Promise<boolean> => {
    const requested = onlySource ? sources.filter(({ key }) => key === onlySource) : sources
    if (requested.length === 0 && sources.length > 0) {
      return false
    }
    let navigable = false
    const loaded = await lifecycle.loadPage(
      page,
      (signal) =>
        mapSettledWithConcurrency(requested, 4, async (source) => {
          signal.throwIfAborted()
          return source.readPage(kind, state, page + 1, pageSize, signal, manual)
        }),
      (results) => {
        navigable =
          page === 0 ||
          results.some(
            (result) =>
              result.status === 'fulfilled' &&
              (result.value.items.length > 0 || result.value.hasMore)
          )
        setSnapshot((previous) => {
          const pages = previous?.key === requestKey ? previous.pages : []
          const previousPage = pages[page] ?? []
          const previousBySource = new Map(previousPage.map((entry) => [entry.source.key, entry]))
          const updates: SourcePage[] = requested.map((source, index) => {
            const result = results[index]
            if (result.status === 'fulfilled') {
              return { source, items: result.value.items, hasMore: result.value.hasMore }
            }
            const prior = previousBySource.get(source.key)
            return {
              source,
              items: prior?.items ?? [],
              hasMore: prior?.hasMore ?? true,
              error: forgeTaskErrorCode(result.reason)
            }
          })
          const nextPages = replaceForgeSourcePage(pages, page, updates, sourceKey)
          const nextSlot = nextPages[page]
          const cleanEnd = page > 0 && forgeSourcePageIsCleanEnd(nextSlot, sources.length)
          const previousEnd = previous?.key === requestKey ? previous.endPage : null
          return {
            key: requestKey,
            pages: nextPages,
            endPage: cleanEnd
              ? Math.min(previousEnd ?? page, page)
              : previousEnd === page && forgeSourcePageIsNavigable(page, nextSlot)
                ? null
                : previousEnd
          }
        })
      }
    )
    return loaded && navigable
  }

  const initialize = useEffectEvent(() => {
    void loadPage(0, manualRevision.current === revision && revision > 0)
    manualRevision.current = 0
  })

  useEffect(() => {
    initialize()
  }, [requestKey])

  const rowsAt = useCallback(
    (page: number): ForgeTaskRowItem[] =>
      active ? forgeRowsOnPage(active, page, sourceKey, itemKey, compareTasks) : [],
    [active]
  )
  const rows = useMemo(
    () =>
      active
        ? active.flatMap((_, page) =>
            forgeRowsOnPage(active, page, sourceKey, itemKey, compareTasks)
          )
        : [],
    [active]
  )
  const errors = (active ?? []).flatMap((slot) =>
    (slot ?? []).flatMap(({ source, error }) => (error ? [{ source, error }] : []))
  )
  const deduplicatedErrors = [
    ...new Map(errors.map(({ source, error }) => [source.key, { source, error }])).values()
  ]
  const hasMoreAt = (page: number): boolean =>
    (active?.[page] ?? []).some(({ hasMore, error }) => hasMore && !error)

  return {
    requestKey,
    rows,
    rowsAt,
    pages: active ?? [],
    endPage: snapshot?.key === requestKey ? snapshot.endPage : null,
    errors: deduplicatedErrors,
    loading: sources.length > 0 && active === null,
    pending: sources.length > 0 && (active === null || lifecycle.paginationLoading),
    loadingTargetPage: lifecycle.loadingTargetPage,
    hasMoreAt,
    isNavigable: (page: number) => forgeSourcePageIsNavigable(page, active?.[page]),
    refresh: (manual = true) => {
      lifecycle.invalidate()
      const next = ++nextRevision.current
      manualRevision.current = manual ? next : 0
      setRevision(next)
    },
    loadPage,
    retry: (key: string) => {
      let page = 0
      for (let index = 0; index < (active?.length ?? 0); index += 1) {
        if (active?.[index]?.some((entry) => entry.source.key === key && entry.error)) {
          page = index
        }
      }
      return loadPage(page, true, key)
    }
  }
}
