import type { UpdateCheckOptions } from '#shared/updater/update-status-types'
import { ChosenBuildChecks } from './checks/chosen-build-checks'
import { ForkEntrancePolicy } from './checks/fork-entrance-policy'
import { UpdateCheckFailures } from './checks/update-check-failures'
import { UpdateCheckMonitors } from './checks/update-check-monitors'
import { UpdateCheckResults } from './checks/update-check-results'
import { UpdateCheckRun } from './checks/update-check-run'
import { UpdateCheckSchedule } from './checks/update-check-schedule'
import { UpdateChecks } from './checks/update-checks'
import { InstallHandoff } from './install/install-handoff'
import { InstallPreparation } from './install/install-preparation'
import { InstallRequests } from './install/install-requests'
import { MacStagingWatch } from './install/mac-staging-watch'
import { QuitTimeInstall } from './install/quit-time-install'
import { RequiredTeamRestart } from './install/required-team-restart'
import { UpdateInstaller } from './install/update-installer'
import { AvailableUpdate } from './lifecycle/available-update'
import { TeamUpdateRules } from './lifecycle/team-update-rules'
import { UpdateDownloads } from './lifecycle/update-downloads'
import { UpdateStatusPublisher } from './lifecycle/update-status-publisher'
import { UpdaterSettings } from './lifecycle/updater-settings'
import { UpdateNudgeCampaign } from './nudges/update-nudge-campaign'
import { ReleaseFeedPin } from './releases/release-feed-pin'
import { UpdateFeed } from './releases/update-feed'
import { ForkUpdateManager } from './fork-release/fork-update-manager'
import { runVerifiedForkUpdateDownload } from './fork-release/fork-update-download'
import { updaterShutdownSignal } from './lifecycle/updater-setup-registration'

export type UpdaterCollaborators = ReturnType<typeof createUpdaterCollaborators>

/** Builds the parts of the updater, each from the ones before it; a function reaches a later part. */
export function createUpdaterCollaborators() {
  // What is offered, and what is shown about it.
  const settings = new UpdaterSettings()
  const feed = new UpdateFeed()
  const nudges = new UpdateNudgeCampaign()
  const available = new AvailableUpdate(feed)
  const fork = new ForkUpdateManager({
    sendStatus: (next) => {
      status.send(next)
      if (next.state === 'available') {
        available.offer(next.version)
        available.setReleaseUrl(next.releaseUrl ?? '')
      }
    },
    onCheckComplete: () => schedule.recordCompletedCheck(),
    schedule: (delayMs) => schedule.scheduleIn(delayMs),
    autoDownloadEnabled: () => settings.isAutomaticDownloadAndInstallEnabled(),
    onAutoDownload: () => {
      if (fork.isApplicable()) {
        void runVerifiedForkUpdateDownload(fork, feed.autoUpdater(), {
          getStatus: () => status.current,
          sendStatus: (next) => status.send(next),
          setAvailableVersion: (version) => available.offer(version),
          isDownloadInFlight: () => available.isDownloadInFlight,
          setDownloadInFlight: (value) =>
            value ? available.beginDownload(available.version ?? '', true) : available.endDownload()
        })
        return
      }
      downloads.download()
    }
  })
  const check = new UpdateCheckRun({
    feed,
    fork,
    onStall: () => results.settleStalled()
  })
  const status = new UpdateStatusPublisher({
    settings,
    feed,
    available,
    check,
    nudges,
    checkFromMenu: (options: UpdateCheckOptions) => checks.checkFromMenu(options),
    fork
  })
  const schedule = new UpdateCheckSchedule({
    settings,
    runBackgroundCheck: () => checks.runInBackground(),
    fork
  })
  const teamRules = new TeamUpdateRules({
    settings,
    feed,
    available,
    check,
    status,
    schedule,
    fork,
    onWithdraw: () => downloads.invalidateActiveAttempt()
  })
  const handoff = new InstallHandoff()
  const macStaging = new MacStagingWatch(status)

  // Checking.
  const results: UpdateCheckResults = new UpdateCheckResults({
    feed,
    available,
    check,
    status,
    schedule,
    nudges,
    reportCheckFailure: (message, userInitiated) => void failures.report(message, userInitiated)
  })
  const failures: UpdateCheckFailures = new UpdateCheckFailures({
    settings,
    feed,
    available,
    check,
    status,
    schedule,
    results,
    nudges
  })
  const forkEntrance: ForkEntrancePolicy = new ForkEntrancePolicy({
    fork,
    settings,
    status,
    schedule,
    teamRules
  })
  const chosenBuilds = new ChosenBuildChecks({
    settings,
    feed,
    available,
    check,
    status,
    results,
    nudges,
    forkEntrance
  })
  const checks: UpdateChecks = new UpdateChecks({
    settings,
    feed,
    check,
    fork,
    forkEntrance,
    status,
    schedule,
    results,
    failures,
    teamRules,
    feedPin: new ReleaseFeedPin({ settings, feed, check, teamRules }),
    chosenBuilds,
    nudges,
    handoff,
    macStaging
  })
  forkEntrance.connectChecks(checks)
  const monitors = new UpdateCheckMonitors({
    settings,
    check,
    status,
    schedule,
    results,
    checks,
    teamRules,
    nudges,
    fork,
    forkEntrance,
    invalidateActiveDownload: () => downloads.invalidateActiveAttempt()
  })
  forkEntrance.connectMonitors(monitors)
  fork.onIdentityReadFailed = () => checks.noteForkIdentityRetry()
  fork.onIdentityResolved = () => {
    if (!updaterShutdownSignal.aborted) {
      forkEntrance.rearmCadence()
    }
  }

  // Installing.
  const quitTimeInstall = new QuitTimeInstall({ settings, feed, status, teamRules })
  const requiredRestart: RequiredTeamRestart = new RequiredTeamRestart({
    settings,
    status,
    teamRules,
    quitTimeInstall,
    install: (isCurrent) => installs.request('team-policy', isCurrent)
  })
  const preparation = new InstallPreparation({
    settings,
    status,
    teamRules,
    handoff,
    requiredRestart
  })
  const installer = new UpdateInstaller({
    settings,
    feed,
    check,
    status,
    handoff,
    preparation,
    quitTimeInstall,
    requiredRestart
  })
  const installs: InstallRequests = new InstallRequests({
    settings,
    fork,
    feed,
    available,
    check,
    status,
    teamRules,
    handoff,
    preparation,
    quitTimeInstall,
    requiredRestart,
    installer
  })
  const downloads = new UpdateDownloads({
    settings,
    feed,
    available,
    check,
    status,
    schedule,
    teamRules,
    quitTimeInstall,
    requiredRestart,
    macStaging,
    handoff,
    preparation,
    installs,
    recheck: (options) => checks.checkFromMenu(options)
  })

  return {
    settings,
    fork,
    feed,
    nudges,
    available,
    check,
    status,
    schedule,
    teamRules,
    handoff,
    macStaging,
    results,
    failures,
    chosenBuilds,
    checks,
    monitors,
    quitTimeInstall,
    requiredRestart,
    preparation,
    installer,
    installs,
    downloads
  }
}
