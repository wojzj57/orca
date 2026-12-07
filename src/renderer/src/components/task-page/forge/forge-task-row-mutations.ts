import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { ForgeTask, ForgeTaskAction } from '../../../../../shared/work-items/forge-task'
import { taskError } from './TaskListState'
import {
  forgeTaskErrorCode,
  forgeTaskRowKey,
  type ForgeTaskRowItem
} from './use-forge-task-list'
import { taskWithDetail } from './use-forge-task-reads'

type ForgeTaskRowStart = {
  row: ForgeTaskRowItem
  reuseExisting: boolean
  start: (repo: Repo, item: ForgeTask, options?: { reuseExisting?: boolean }) => Promise<void>
  startInProgress: { current: boolean }
  setStarting: (key: string | null) => void
  t: Translate
}

export async function startForgeTaskRow({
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
  t: Translate
}

export async function updateForgeTaskRow({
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

