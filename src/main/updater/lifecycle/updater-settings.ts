import { app } from 'electron'
import type { AutomaticUpdateMode } from '../../../shared/updater/automatic-update-mode'
import type { ReleaseChannel } from '../../../shared/updater/release-channel'
import type { UpdateCheckOptions } from '../../../shared/updater/update-status-types'
import {
  isTeamUpdatesDisabled,
  requiredMinimumVersion,
  type TeamUpdatePolicy
} from '../releases/updater-release-policy'
import { hasServeUpdateSupervisor } from '../serve-update-handoff'
import type { ForkUpdateManager } from '../fork-release/fork-update-manager'
import {
  arePublicUpdatesDisabled,
  isForkBVersion
} from '#shared/updater/fork-release-update-policy'
import type { UpdateInstallMode } from './updater-state'
import type { UpdateCheckVariant } from './updater-types'

export type UpdaterSettingsSource = {
  getLastUpdateCheckAt?: () => number | null
  setLastUpdateCheckAt?: (timestamp: number | null) => void
  getReleaseChannelOverride?: () => ReleaseChannel | null
  getTeamUpdatePolicy?: () => TeamUpdatePolicy | undefined
  getUpdateDelayDays?: () => number
  getAutomaticUpdateMode?: () => AutomaticUpdateMode
  getAutomaticUpdates?: () => boolean
  installMode?: UpdateInstallMode
}

export function resolveUpdateInstallMode(isServeMode: boolean): UpdateInstallMode {
  if (!isServeMode) {
    return 'interactive'
  }
  return hasServeUpdateSupervisor() ? 'supervised-headless-serve' : 'unsupported-headless-serve'
}

/** What this device and its team ask of updates, read fresh on every use. */
export class UpdaterSettings {
  private source: UpdaterSettingsSource = {}
  private fork: ForkUpdateManager | null = null

  connect(source: UpdaterSettingsSource, fork?: ForkUpdateManager): void {
    this.source = source
    this.fork = fork ?? null
  }

  get installMode(): UpdateInstallMode {
    return this.source.installMode ?? 'interactive'
  }

  get updateDelayDays(): (() => number) | null {
    return this.source.getUpdateDelayDays ?? null
  }

  teamPolicy(): TeamUpdatePolicy | undefined {
    return this.source.getTeamUpdatePolicy?.()
  }

  memberChannel(): ReleaseChannel | null {
    return this.source.getReleaseChannelOverride?.() ?? null
  }

  lastCheckAt(): number | null {
    return this.source.getLastUpdateCheckAt?.() ?? null
  }

  saveLastCheckAt(): void {
    this.source.setLastUpdateCheckAt?.(Date.now())
  }

  clearLastCheckAt(): void {
    this.source.setLastUpdateCheckAt?.(null)
  }

  isTeamUpdatesDisabled(): boolean {
    return isTeamUpdatesDisabled(this.teamPolicy(), app.getVersion())
  }

  areBackgroundChecksEnabled(): boolean {
    const mode = this.effectiveMode()
    if (this.fork?.isApplicable()) {
      return mode !== 'off' && !this.isTeamUpdatesDisabled()
    }
    return mode !== 'off'
  }

  isAutomaticDownloadAndInstallEnabled(): boolean {
    return this.effectiveMode() === 'auto'
  }

  checkVariant(options?: UpdateCheckOptions): UpdateCheckVariant {
    const teamChannel = this.teamPolicy()?.updateChannel
    if (teamChannel) {
      return teamChannel === 'rc' ? 'prerelease' : 'default'
    }
    if (options?.includePerfPrerelease) {
      return 'perf'
    }
    if (options?.includePrerelease) {
      return 'prerelease'
    }
    // Persisted RC preference applies to routine checks; dev channels still require explicit tags.
    if (this.memberChannel() === 'rc') {
      return 'prerelease'
    }
    return 'default'
  }

  private effectiveMode(): AutomaticUpdateMode {
    const team = this.teamPolicy()
    const currentVersion = app.getVersion()
    // Fork b checks use off/notify/auto but route through the Fork-only strategy, never the upstream feed.
    if (arePublicUpdatesDisabled(currentVersion) || isForkBVersion(currentVersion)) {
      return this.fork?.isApplicable()
        ? (this.source.getAutomaticUpdateMode?.() ??
            (this.source.getAutomaticUpdates?.() ? 'auto' : 'notify'))
        : 'off'
    }
    if (isTeamUpdatesDisabled(team, currentVersion)) {
      return 'off'
    }
    const localMode =
      this.source.getAutomaticUpdateMode?.() ??
      (this.source.getAutomaticUpdates?.() === false ? 'notify' : 'auto')
    if (
      localMode === 'off' &&
      (team?.forceUpdates === true || requiredMinimumVersion(team, currentVersion) !== undefined)
    ) {
      return 'notify'
    }
    return localMode
  }
}
