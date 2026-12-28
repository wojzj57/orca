import { app } from 'electron'
import { updaterCodedMessage } from '#shared/updater/updater-failure-copy'
import { isForkReleaseVersion } from '#shared/updater/fork-release-update-policy'
import type { ForkUpdateManager } from '../fork-release/fork-update-manager'
import { UpdaterCodedError } from '../lifecycle/updater-coded-error'
import type { TeamUpdateRules } from '../lifecycle/team-update-rules'
import type { UpdaterSettings } from '../lifecycle/updater-settings'
import type { UpdateStatusPublisher } from '../lifecycle/update-status-publisher'
import type { UpdateChecks } from './update-checks'
import type { UpdateCheckMonitors } from './update-check-monitors'
import type { UpdateCheckSchedule } from './update-check-schedule'

/** Team policy and shutdown veto every Fork entrance, including an offer already in flight. */
export class ForkEntrancePolicy {
  constructor(
    private readonly updater: {
      fork: ForkUpdateManager
      settings: UpdaterSettings
      status: UpdateStatusPublisher
      schedule: UpdateCheckSchedule
      teamRules: TeamUpdateRules
    }
  ) {}

  private checks: UpdateChecks | null = null
  private monitors: UpdateCheckMonitors | null = null

  connectChecks(checks: UpdateChecks): void {
    this.checks = checks
  }

  connectMonitors(monitors: UpdateCheckMonitors): void {
    this.monitors = monitors
  }

  private cancelForkOffer(): boolean {
    const { fork, status } = this.updater
    if (!fork.isApplicable()) {
      return false
    }
    fork.cancelCheck()
    return (
      status.current.state === 'checking' ||
      (status.current.state === 'error' && !!status.current.forkReleaseUrl)
    )
  }

  /** A disabled team must never leave a Fork check, offer or cadence behind. */
  revokeForDisabledTeam(): void {
    const { status, schedule, teamRules } = this.updater
    this.checks?.setTeamPolicyVeto(true)
    schedule.clear()
    if (this.cancelForkOffer()) {
      status.send({ state: 'error', ...updaterCodedMessage('teamUpdatePolicy') })
    }
    if (
      status.current.state === 'available' ||
      status.current.state === 'downloading' ||
      status.current.state === 'downloaded'
    ) {
      teamRules.hold(status.pendingInstallVersion(), false)
    }
  }

  clearTeamPolicyVeto(): void {
    this.checks?.setTeamPolicyVeto(false)
  }

  /** A delayed identity becoming applicable re-arms the shared Fork cadence once. */
  rearmCadence(): void {
    this.checks?.rearmForkCadence()
    this.monitors?.armAfterIdentityResolved()
  }

  /** Public build selection has no Fork source; a team veto still wins over the empty list. */
  assertBuildSelectionAllowed(): void {
    if (isForkReleaseVersion(app.getVersion()) && this.updater.settings.isTeamUpdatesDisabled()) {
      throw new UpdaterCodedError('teamUpdatePolicy')
    }
  }
}
