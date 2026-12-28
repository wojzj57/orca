import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ForgeTask, ForgeTaskDetail } from '../../../../../shared/work-items/forge-task'
import { settleTaskDetailRead } from '@/lib/work-items/task-detail-read-settlement'
import { forgeTaskErrorCode, forgeTaskRowKey, type ForgeTaskRowItem } from './use-forge-task-list'

type TaskRead<T> = { data: T } | { error: string }

function createReadTracker<T>(scopeKey: string) {
  return {
    scopeKey,
    completed: new Map<string, TaskRead<T>>(),
    pending: new Map<string, Promise<T | undefined>>(),
    controllers: new Set<AbortController>()
  }
}

function taskReadKey(row: ForgeTaskRowItem): string {
  return JSON.stringify([
    forgeTaskRowKey(row),
    row.item.sourceSha,
    row.item.updatedAt,
    row.item.state
  ])
}

function useTrackedForgeRead<T>(
  scopeKey: string,
  read: (row: ForgeTaskRowItem, signal: AbortSignal) => Promise<T>
) {
  // Keep the mutable caches scoped to the read, including under React Compiler.
  const tracker = useMemo(() => createReadTracker<T>(scopeKey), [scopeKey])
  const [snapshot, setSnapshot] = useState<{
    tracker: typeof tracker
    results: ReadonlyMap<string, TaskRead<T>>
  } | null>(null)
  useEffect(
    () => () => {
      for (const controller of tracker.controllers) {
        controller.abort()
      }
      tracker.pending.clear()
    },
    [tracker]
  )

  const load = useCallback(
    (row: ForgeTaskRowItem, retry = false): Promise<T | undefined> => {
      const key = taskReadKey(row)
      const running = tracker.pending.get(key)
      if (running) {
        return running
      }
      const saved = tracker.completed.get(key)
      if (saved && !retry) {
        return Promise.resolve('data' in saved ? saved.data : undefined)
      }
      const controller = new AbortController()
      tracker.controllers.add(controller)
      const pending = Promise.resolve().then(() => read(row, controller.signal))
      const request: Promise<T | undefined> = settleTaskDetailRead(pending, {
        ownsRequest: (): boolean => tracker.pending.get(key) === request,
        isCurrent: () => !controller.signal.aborted
      })
        .then((settled) => {
          if (settled.status === 'superseded') {
            return undefined
          }
          const answer: TaskRead<T> =
            settled.status === 'accepted'
              ? { data: settled.data }
              : { error: forgeTaskErrorCode(settled.error) }
          tracker.completed.set(key, answer)
          setSnapshot({ tracker, results: new Map(tracker.completed) })
          return settled.status === 'accepted' ? settled.data : undefined
        })
        .finally(() => {
          if (tracker.pending.get(key) === request) {
            tracker.pending.delete(key)
          }
          tracker.controllers.delete(controller)
        })
      tracker.pending.set(key, request)
      return request
    },
    [read, tracker]
  )

  return {
    load,
    result: (row: ForgeTaskRowItem): TaskRead<T> | undefined =>
      snapshot?.tracker === tracker ? snapshot.results.get(taskReadKey(row)) : undefined
  }
}

const readSummary = ({ source, item }: ForgeTaskRowItem, signal: AbortSignal) =>
  source.readDetail(item, signal, false)
const readDetail = ({ source, item }: ForgeTaskRowItem, signal: AbortSignal) =>
  source.readDetail(item, signal)
const readChecks = ({ source, item }: ForgeTaskRowItem, signal: AbortSignal) =>
  source.readChecks(item, signal)

export function useForgeTaskReads(scopeKey: string) {
  return {
    summary: useTrackedForgeRead(scopeKey, readSummary),
    detail: useTrackedForgeRead(scopeKey, readDetail),
    checks: useTrackedForgeRead(scopeKey, readChecks)
  }
}

export function taskWithDetail(item: ForgeTask, detail?: ForgeTaskDetail): ForgeTask {
  if (!detail) {
    return item
  }
  return {
    ...item,
    ...detail.item,
    updatedAt: detail.item.updatedAt ?? item.updatedAt,
    labels: detail.item.labels ?? item.labels,
    author: detail.item.author ?? item.author
  }
}
