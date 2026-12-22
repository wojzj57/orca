import { app, shell } from 'electron'
import {
  compareForkBVersions,
  getForkReleaseUrl,
  isForkBVersion,
  parseForkBVersion
} from '../../../shared/updater/fork-release-update-policy'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'
import {
  forkFeedOptions,
  getForkReleaseConfig,
  type ForkReleaseConfig
} from './fork-release-config'
import {
  GitHubForkUpdateSource,
  type ForkReleaseArtifacts,
  type ForkReleaseCandidate,
  type ForkUpdateSource
} from './fork-update-source'
import {
  forkArtifactIdentity,
  matchesForkArtifactIdentity,
  resolveForkUpdateDecision,
  verifyForkUpdateArtifacts,
  type ForkArtifactIdentity,
  type ForkTrustedCandidate
} from './fork-update-policy'
import { forkInstallerPath } from './fork-update-cache'
import { acceptsForkUpdateTarget } from './fork-update-download'
import { isPackagedForkReleaseClient, type ForkBuildIdentityReader } from './fork-build-identity'

export type ForkUpdateManagerDeps = {
  config?: ForkReleaseConfig
  source?: ForkUpdateSource
  getVersion?: () => string
  sendStatus?: (status: UpdateStatus) => void
  onCheckComplete?: () => void
  schedule?: (delayMs: number) => void
  autoDownloadEnabled?: () => boolean
  onAutoDownload?: () => void
  isForkBuild?: ForkBuildIdentityReader
}

export type ForkPendingDownload = {
  candidate: ForkTrustedCandidate
  identity: ForkArtifactIdentity
}

/** Owns Fork-only discovery, trust, scheduling and the cache/install boundary. */
export class ForkUpdateManager {
  private readonly config: ForkReleaseConfig
  private readonly source: ForkUpdateSource
  private readonly getVersion: () => string
  private readonly send: (status: UpdateStatus) => void
  private readonly onCheckComplete: () => void
  private readonly schedule: (delayMs: number) => void
  private readonly autoDownloadEnabled: () => boolean
  private readonly onAutoDownload: () => void
  private readonly isForkBuild: () => boolean | Promise<boolean>
  private activeCheck: Promise<void> | null = null
  private trusted: ForkTrustedCandidate | null = null
  private download: ForkPendingDownload | null = null
  private status: UpdateStatus = { state: 'idle' }
  private manualCandidate: ForkReleaseCandidate | null = null
  private applicable = false
  private applicabilityResolved = false

  constructor(deps: ForkUpdateManagerDeps = {}) {
    this.config = deps.config ?? getForkReleaseConfig()
    this.source = deps.source ?? new GitHubForkUpdateSource(this.config.signatureVerifier)
    this.getVersion = deps.getVersion ?? (() => app.getVersion())
    this.send = (status) => {
      this.status = status
      deps.sendStatus?.(status)
    }
    this.onCheckComplete = deps.onCheckComplete ?? (() => {})
    this.schedule = deps.schedule ?? (() => {})
    this.autoDownloadEnabled = deps.autoDownloadEnabled ?? (() => false)
    this.onAutoDownload = deps.onAutoDownload ?? (() => {})
    this.isForkBuild =
      deps.isForkBuild ??
      (() =>
        isPackagedForkReleaseClient({
          version: this.getVersion(),
          isPackaged: app.isPackaged,
          platform: process.platform,
          arch: process.arch
        }))
  }

  /** Startup-only identity check; cached so subsequent entrances stay synchronous. */
  async resolveApplicability(): Promise<boolean> {
    this.applicable = (await this.isForkBuild()) && app.isPackaged
    this.applicabilityResolved = true
    return this.applicable
  }

  isApplicable(): boolean {
    if (!this.applicabilityResolved) {
      const syncIdentity = this.isForkBuild()
      if (typeof syncIdentity === 'boolean') {
        this.applicable = syncIdentity && app.isPackaged
        this.applicabilityResolved = true
      }
    }
    return this.applicable
  }

  getStatus(): UpdateStatus {
    return this.status
  }

  currentVersion(): string {
    return this.getVersion()
  }

  clearTrustedCandidate(): void {
    this.trusted = null
    this.download = null
  }

  /** One check at a time; all entrances (menu, settings, background, timer) share it. */
  check(userInitiated: boolean): void {
    if (!this.isApplicable() || this.activeCheck) {
      return
    }
    this.send({ state: 'checking', userInitiated: userInitiated || undefined })
    this.activeCheck = this.runCheck(userInitiated)
      .catch((error: unknown) => {
        this.clearTrustedCandidate()
        this.send({
          state: 'error',
          ...updaterCodedMessage('forkUpdateVerificationFailed'),
          userInitiated: userInitiated || undefined
        })
        console.warn('[fork-updater] check failed:', error)
      })
      .finally(() => {
        this.activeCheck = null
        this.onCheckComplete()
      })
  }

  private async runCheck(userInitiated: boolean): Promise<void> {
    const result = await this.source.listReleases()
    if (result.error) {
      throw new Error(result.error)
    }
    const decision = await resolveForkUpdateDecision(
      result.candidates,
      this.getVersion(),
      this.config,
      (candidate) => this.source.fetchReleaseArtifacts(candidate)
    )
    if (decision.kind === 'none') {
      this.clearTrustedCandidate()
      this.manualCandidate = null
      this.send({ state: 'not-available', userInitiated: userInitiated || undefined })
      this.schedule(this.config.checkIntervalMs)
      return
    }
    if (decision.kind === 'manual') {
      this.clearTrustedCandidate()
      this.manualCandidate = decision.candidate
      this.send({
        state: 'error',
        ...updaterCodedMessage('forkUnsignedOfficialRelease', {
          version: decision.candidate.version
        }),
        version: decision.candidate.version,
        forkReleaseUrl: decision.candidate.htmlUrl,
        userInitiated: userInitiated || undefined,
        retryable: false
      })
      this.schedule(this.config.checkIntervalMs)
      return
    }
    this.manualCandidate = null
    this.trusted = await this.buildTrustedCandidate(decision.candidate)
    this.send({
      state: 'available',
      version: decision.manifest.version,
      changelog: null,
      releaseUrl: decision.manifest.releaseUrl
    })
    if (this.autoDownloadEnabled()) {
      this.onAutoDownload()
    }
    this.schedule(this.config.checkIntervalMs)
  }

  private async buildTrustedCandidate(
    candidate: ForkReleaseCandidate
  ): Promise<ForkTrustedCandidate> {
    const artifacts = await this.source.fetchReleaseArtifacts(candidate)
    if (!artifacts?.signature) {
      throw new Error('Trusted candidate lost its signature')
    }
    const trust = await verifyForkUpdateArtifacts(artifacts, this.config)
    if (!trust.ok) {
      throw new Error(`Trusted candidate no longer verifies: ${trust.reason}`)
    }
    return {
      candidate,
      manifest: artifacts.manifest,
      manifestBytes: artifacts.manifestBytes,
      signature: artifacts.signature,
      checksums: artifacts.checksums,
      feedUrl: forkFeedOptions(candidate.tag).url
    }
  }

  /** Trusted verification plus a numeric newer-only comparison before any native download. */
  async prepareDownload(): Promise<ForkTrustedCandidate | null> {
    const trusted = this.trusted
    if (!trusted) {
      return null
    }
    const current = this.getVersion()
    if (
      !isForkBVersion(current) ||
      (compareForkBVersions(current, trusted.manifest.version) ?? 1) >= 0
    ) {
      this.clearTrustedCandidate()
      return null
    }
    if (!this.config.signatureConfigured || !this.config.signatureVerifier) {
      this.clearTrustedCandidate()
      return null
    }
    const verified = await this.config.signatureVerifier.verify(
      trusted.manifestBytes,
      trusted.signature
    )
    if (!verified) {
      this.clearTrustedCandidate()
      return null
    }
    this.download = {
      candidate: trusted,
      identity: forkArtifactIdentity(trusted)
    }
    return trusted
  }

  /** Rejects a cached package unless its identity matches this exact verified candidate. */
  isDownloadedPackageTrusted(identity: ForkArtifactIdentity): boolean {
    return (
      this.download !== null &&
      matchesForkArtifactIdentity(identity, this.download.candidate) &&
      identity.tag === this.download.identity.tag
    )
  }

  getTrustedDownload(): ForkPendingDownload | null {
    return this.download
  }

  discardDownload(): void {
    this.download = null
    this.trusted = null
  }

  /** Re-checks the live candidate at click time; no renderer URL, upstream or stale candidate is trusted. */
  openManualReleasePage(): void {
    const candidate = this.manualCandidate
    const parsed = candidate ? parseForkBVersion(candidate.version) : null
    if (!candidate || !parsed || this.status.state !== 'error') {
      return
    }
    const expected = getForkReleaseUrl(parsed.tag)
    if (
      this.status.messageCode !== 'forkUnsignedOfficialRelease' ||
      this.status.forkReleaseUrl !== expected ||
      candidate.htmlUrl !== expected ||
      !acceptsForkUpdateTarget(this.getVersion(), candidate.version) ||
      this.config.signatureConfigured ||
      this.getTrustedDownload() !== null
    ) {
      return
    }
    void shell.openExternal(expected)
  }

  getFeedOptions(): ReturnType<typeof getGenericUpdateFeedOptions> | null {
    const download = this.download
    return download ? getGenericUpdateFeedOptions(download.candidate.feedUrl) : null
  }

  installerPathForTrustedDownload(): string | null {
    return this.download ? forkInstallerPath() : null
  }
}

/** @internal — test seam for a replaceable source and injected verifier. */
export function createForkUpdateManager(deps: ForkUpdateManagerDeps): ForkUpdateManager {
  return new ForkUpdateManager(deps)
}

export type { ForkReleaseArtifacts }
