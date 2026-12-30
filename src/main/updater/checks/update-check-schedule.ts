import { nextAutoUpdateCheckDelayMs } from '#shared/updater/automatic-update-mode'
import type { UpdaterSettings } from '../lifecycle/updater-settings'
import type { ForkUpdateManager } from '../fork-release/fork-update-manager'
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  AUTO_UPDATE_RETRY_INTERVAL_MS,
  MAX_AUTO_UPDATE_RETRY_INTERVAL_MS,
  TEAM_POLICY_CHECK_RETRY_MS
} from '../lifecycle/updater-state'

/** A last check in the future means the clock moved back, so it is due now and the next result replaces it. */
export function dailyCheckDelayMs(lastCheckAt: number | null): number {
  return nextAutoUpdateCheckDelayMs(lastCheckAt, Date.now(), AUTO_UPDATE_CHECK_INTERVAL_MS)
}

/** The timer for the next automatic check, and how far failures have pushed it back. */
export class UpdateCheckSchedule {
  private teamPolicyCheckPending = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private consecutiveRetries = 0
  private nextRetryAt: number | null = null

  constructor(
    private readonly updater: {
      settings: UpdaterSettings
      runBackgroundCheck: () => boolean
      fork: ForkUpdateManager
    }
  ) {}

  get isArmed(): boolean {
    return this.timer !== null
  }

  get isTeamPolicyCheckPending(): boolean {
    return this.teamPolicyCheckPending
  }

  /** True while a failure retry backoff deadline is still in the future. */
  isRetryBackoffActive(now: number = Date.now()): boolean {
    if (this.nextRetryAt === null) {
      return false
    }
    if (now >= this.nextRetryAt || this.nextRetryAt - now > MAX_AUTO_UPDATE_RETRY_INTERVAL_MS) {
      this.nextRetryAt = null
      return false
    }
    return true
  }

  /** Keeps retries short until a check has run under the changed team policy. */
  markTeamPolicyCheckPending(): void {
    this.teamPolicyCheckPending = true
    this.nextRetryAt = null
  }

  clearTeamPolicyCheckPending(): void {
    this.teamPolicyCheckPending = false
  }

  scheduleIn(delayMs: number): void {
    if (!this.updater.settings.areBackgroundChecksEnabled()) {
      this.clear()
      return
    }
    // The Fork manager's cadence is its own; an upstream timer must not double-check the release feed.
    if (this.updater.fork.isApplicable()) {
      if (this.timer) {
        clearTimeout(this.timer)
      }
      const interval =
        delayMs === AUTO_UPDATE_RETRY_INTERVAL_MS
          ? Math.min(
              AUTO_UPDATE_RETRY_INTERVAL_MS * 2 ** this.consecutiveRetries,
              MAX_AUTO_UPDATE_RETRY_INTERVAL_MS
            )
          : delayMs
      if (delayMs === AUTO_UPDATE_RETRY_INTERVAL_MS) {
        this.consecutiveRetries += 1
      }
      this.timer = setTimeout(() => {
        if (!this.updater.runBackgroundCheck()) {
          this.scheduleIn(AUTO_UPDATE_CHECK_INTERVAL_MS)
        }
      }, interval)
      return
    }
    let effectiveDelayMs = delayMs
    // The retry constant identifies all retry-cadence callers, keeping backoff centralized.
    const isRetrySchedule = delayMs === AUTO_UPDATE_RETRY_INTERVAL_MS
    if (isRetrySchedule) {
      effectiveDelayMs = Math.min(
        AUTO_UPDATE_RETRY_INTERVAL_MS * 2 ** this.consecutiveRetries,
        MAX_AUTO_UPDATE_RETRY_INTERVAL_MS
      )
      this.consecutiveRetries += 1
    }
    if (this.teamPolicyCheckPending) {
      effectiveDelayMs = Math.min(effectiveDelayMs, TEAM_POLICY_CHECK_RETRY_MS)
    }
    this.nextRetryAt =
      isRetrySchedule && !this.teamPolicyCheckPending ? Date.now() + effectiveDelayMs : null
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = setTimeout(() => {
      this.timer = null
      this.nextRetryAt = null
      // Long-running apps need main-process timers independent of renderer/relaunch lifetime.
      this.updater.runBackgroundCheck()
      // Deferred checks and checks claimed by the user may leave the schedule untouched.
      if (!this.isArmed) {
        this.scheduleIn(AUTO_UPDATE_CHECK_INTERVAL_MS)
      }
    }, effectiveDelayMs)
  }

  clear(): void {
    this.nextRetryAt = null
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  recordCompletedCheck(): void {
    this.consecutiveRetries = 0
    this.nextRetryAt = null
    this.updater.settings.saveLastCheckAt()
  }
}
