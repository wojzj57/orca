import { onceStartRetryState } from '../../../shared/automation-once'
import { repairAnsweredTogetherRun } from '../../../shared/automations/history/automation-run-answered-together'
import { pruneAutomationRuns } from '../../../shared/automations/history/automation-run-retention'
import { AUTOMATION_RUN_STATUSES } from '../../../shared/bots/work/bot-activity-schema'
import { isRecord } from './json-record'

export type PendingStart = 'waiting' | 'retry'

function timestamp(value: unknown): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid start retry time')
  }
}

function checkRun(row: Record<string, unknown>, seen: Set<string>): void {
  const { id, trigger, retryableStartFailure } = row
  if (
    typeof id !== 'string' ||
    !id ||
    seen.has(id) ||
    !AUTOMATION_RUN_STATUSES.some((value) => value === row.status) ||
    (trigger !== 'event' && trigger !== 'scheduled' && trigger !== 'manual') ||
    (retryableStartFailure !== undefined && typeof retryableStartFailure !== 'boolean')
  ) {
    throw new Error('Invalid start retry history')
  }
  seen.add(id)
  if (row.status === 'dispatch_failed' && retryableStartFailure === true && trigger !== 'manual') {
    timestamp(row.createdAt)
    timestamp(row.scheduledFor)
    for (const time of [row.startedAt, row.dispatchedAt, row.launchedAt]) {
      if (time != null) {
        timestamp(time)
      }
    }
  }
}

/** An ended dispatch can still leave an enabled wait owing another start, even before its deadline. */
export function pendingStarts(state: Record<string, unknown>, now: number): PendingStart[] {
  const history = state.automationRuns
  if (history == null) {
    return []
  }
  if (!Array.isArray(history)) {
    throw new Error('Invalid automation history')
  }
  const candidates = new Set<string>()
  for (const row of history) {
    if (
      !isRecord(row) ||
      row.status !== 'dispatch_failed' ||
      row.trigger === 'manual' ||
      row.retryableStartFailure === undefined ||
      row.retryableStartFailure === false
    ) {
      continue
    }
    if (
      row.retryableStartFailure !== true ||
      typeof row.automationId !== 'string' ||
      !row.automationId
    ) {
      throw new Error('Unidentified start retry')
    }
    candidates.add(row.automationId)
  }
  if (!candidates.size) {
    return []
  }
  if (!Array.isArray(state.automations)) {
    throw new Error('Missing start retry evidence')
  }
  timestamp(now)
  const waits = new Set<string>()
  const definitions = new Set<string>()
  for (const item of state.automations) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id || definitions.has(item.id)) {
      throw new Error('Ambiguous automation identity')
    }
    definitions.add(item.id)
    if (!candidates.has(item.id) || item.enabled === false || item.once === undefined) {
      continue
    }
    if (item.enabled !== true || !isRecord(item.once)) {
      throw new Error('Invalid one-time automation')
    }
    timestamp(item.createdAt)
    if (item.once.by !== undefined) {
      timestamp(item.once.by)
    }
    waits.add(item.id)
  }
  if (!waits.size) {
    return []
  }

  const seen = new Set<string>()
  const relevant = history.filter((row: unknown) => {
    if (!isRecord(row) || typeof row.automationId !== 'string' || !row.automationId) {
      throw new Error('Unidentified automation history')
    }
    if (!waits.has(row.automationId)) {
      return false
    }
    checkRun(row, seen)
    return true
  })
  // Mirror the public reader's retention and repair before grouping; never change stored rows.
  const retained = pruneAutomationRuns(relevant).map(repairAnsweredTogetherRun)
  const unresolved: PendingStart[] = []
  for (const runs of Map.groupBy(retained, (row) => row.automationId).values()) {
    const retry = onceStartRetryState(runs, now)
    if (retry.kind === 'waiting') {
      timestamp(retry.nextAt)
    }
    if (retry.kind === 'waiting' || retry.kind === 'retry') {
      unresolved.push(retry.kind)
    }
  }
  return unresolved
}
