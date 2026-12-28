import { app, powerMonitor } from 'electron'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { fetchNudge, shouldApplyNudge } from './nudge-campaign'
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  NUDGE_ACTIVATION_COOLDOWN_MS,
  NUDGE_POLL_INTERVAL_MS,
  TEAM_POLICY_CHECK_RETRY_MS
} from '../lifecycle/updater-state'
import { isTeamUpdatesDisabled, type TeamUpdatePolicy } from '../releases/updater-release-policy'
import { UpdaterBuildSelection } from '../releases/updater-build-selection'
import { watchUpdaterShutdown } from '../lifecycle/updater-setup-registration'

export abstract class UpdaterNudge extends UpdaterBuildSelection {
  private nudgeCheckTimer: ReturnType<typeof setTimeout> | null = null
  private nudgeCheckInFlight = false
  private lastNudgeCheckAt = 0

  protected async checkForUpdateNudge(): Promise<void> {
    if (!app.isPackaged) {
      return
    }
    if (this.nudgeCheckInFlight) {
      return
    }
    const now = Date.now()
    if (now - this.lastNudgeCheckAt < NUDGE_ACTIVATION_COOLDOWN_MS) {
      return
    }
    this.lastNudgeCheckAt = now
    this.nudgeCheckInFlight = true
    try {
      const nudge = await fetchNudge()
      if (!nudge || !this.areBackgroundUpdateChecksEnabled()) {
        return
      }
      if (this.currentStatus.state === 'checking' || this.currentStatus.state === 'downloading') {
        return
      }
      const appVersion = app.getVersion()
      if (
        shouldApplyNudge({
          nudge,
          appVersion,
          pendingUpdateNudgeId: this.nudgeCampaign.getPendingId(),
          dismissedUpdateNudgeId: this.nudgeCampaign.getDismissedId()
        })
      ) {
        this.nudgeCampaign.start(nudge.id)
        this.sendToMainWindow('updater:clearDismissal')
        this.runBackgroundUpdateCheck(nudge.id)
      }
    } finally {
      this.nudgeCheckInFlight = false
    }
  }

  protected scheduleUpdateNudgeCheck(): void {
    if (this.nudgeCheckTimer) {
      clearTimeout(this.nudgeCheckTimer)
      this.nudgeCheckTimer = null
    }
    this.nudgeCheckTimer = setTimeout(() => {
      void this.checkForUpdateNudge()
      this.scheduleUpdateNudgeCheck()
    }, NUDGE_POLL_INTERVAL_MS)
  }

  protected armAutomaticUpdateSchedules(options?: {
    lastUpdateCheckAt?: number | null
    forceImmediate?: boolean
  }): void {
    // Keep polling nudge.json even when app updates are off so rollout flags and kill switches stay fresh.
    if (!this.nudgeCheckTimer) {
      this.scheduleUpdateNudgeCheck()
    }
    if (!this.areBackgroundUpdateChecksEnabled()) {
      this.clearAutomaticUpdateTimers()
      return
    }
    if (this.autoUpdateCheckTimer) {
      return
    }
    const lastCheck = options?.lastUpdateCheckAt ?? this._getLastUpdateCheckAt?.() ?? null
    const msSince = lastCheck === null ? Number.POSITIVE_INFINITY : Date.now() - lastCheck
    if (msSince >= AUTO_UPDATE_CHECK_INTERVAL_MS || options?.forceImmediate) {
      this.runBackgroundUpdateCheck()
      this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_CHECK_INTERVAL_MS)
    } else {
      this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_CHECK_INTERVAL_MS - msSince)
    }
  }

  protected startAutomaticUpdateMonitors(options?: {
    lastUpdateCheckAt?: number | null
    forceImmediate?: boolean
  }): void {
    watchUpdaterShutdown()
    void this.checkForUpdateNudge()
    const checkDailyOnWake = () => {
      void this.checkForUpdateNudge()
      if (!this.areBackgroundUpdateChecksEnabled()) {
        return
      }
      if (
        this.backgroundCheckLaunchPending ||
        this.currentStatus.state === 'checking' ||
        this.currentStatus.state === 'downloading'
      ) {
        return
      }
      const lastCheck = this._getLastUpdateCheckAt?.() ?? null
      const msSince = lastCheck === null ? Number.POSITIVE_INFINITY : Date.now() - lastCheck
      if (msSince >= AUTO_UPDATE_CHECK_INTERVAL_MS) {
        this.runBackgroundUpdateCheck()
        this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_CHECK_INTERVAL_MS)
      }
    }
    powerMonitor.on('resume', checkDailyOnWake)
    app.on('browser-window-focus', checkDailyOnWake)
    app.once('will-quit', () => {
      this.clearAutomaticUpdateTimers()
      if (this.cancelForkOffer()) {
        this.currentStatus = { state: 'idle' }
      }
      clearTimeout(this.nudgeCheckTimer ?? undefined)
      this.nudgeCheckTimer = null
      powerMonitor.removeListener('resume', checkDailyOnWake)
      app.removeListener('browser-window-focus', checkDailyOnWake)
    })
    this.armAutomaticUpdateSchedules(options)
  }

  private cancelForkOffer(): boolean {
    const fork = this.getForkUpdateManager()
    if (!fork) {
      return false
    }
    fork.cancelCheck()
    return (
      this.currentStatus.state === 'checking' ||
      (this.currentStatus.state === 'error' && !!this.currentStatus.forkReleaseUrl)
    )
  }

  protected applyTeamPolicyUpdateChange(next: TeamUpdatePolicy | undefined): void {
    if (isTeamUpdatesDisabled(next, app.getVersion())) {
      this.clearAutomaticUpdateTimers()
      if (this.cancelForkOffer()) {
        this.sendStatus({ state: 'error', ...updaterCodedMessage('teamUpdatePolicy') })
      }
      this.cancelInFlightBackgroundUpdateCheck({ includeUserInitiated: true })
      if (
        this.currentStatus.state === 'available' ||
        this.currentStatus.state === 'downloading' ||
        this.currentStatus.state === 'downloaded'
      ) {
        this.holdUpdateForTeamPolicy(this.getPendingInstallVersion(), false)
      }
      return
    }
    if (!this.areBackgroundUpdateChecksEnabled()) {
      this.clearAutomaticUpdateTimers()
      this.cancelInFlightBackgroundUpdateCheck()
      return
    }
    if (!this.nudgeCheckTimer) {
      this.scheduleUpdateNudgeCheck()
    }
    this.teamPolicyCheckPending = true
    if (!this.runBackgroundUpdateCheck()) {
      this.scheduleAutomaticUpdateCheck(TEAM_POLICY_CHECK_RETRY_MS)
    }
  }

  /** Abandon only an unacted local/pinned update and restore the release feed. */
  protected dismissAvailableUpdate(): void {
    if (this.activeUpdateSource === 'release' && !this.isPinnedBuildActive) {
      return
    }
    if (this.localBuildSelectionInProgress || this.pinnedBuildSelectionInProgress) {
      return
    }
    // Downloading/downloaded cards still own the pinned feed and downgrade permission.
    if (this.currentStatus.state !== 'available') {
      return
    }
    this.clearAvailableUpdateContext()
    this.restoreReleaseUpdateSource()
    // Clear available status or Retry could download the abandoned version from the restored feed.
    this.sendStatus({ state: 'idle' })
  }
}
