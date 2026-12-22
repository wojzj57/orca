import { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'
import {
  FORK_RELEASE_CHANNEL,
  FORK_RELEASE_PRODUCT,
  FORK_RELEASE_REPOSITORY,
  FORK_RELEASE_TARGET
} from '../../../shared/updater/fork-release-update-policy'

/** Local distribution policy. Remote manifests and sources can never enable trust or widen a binding. */
export const FORK_RELEASE_CONFIG = {
  product: FORK_RELEASE_PRODUCT,
  channel: FORK_RELEASE_CHANNEL,
  target: FORK_RELEASE_TARGET,
  repository: FORK_RELEASE_REPOSITORY,
  checkIntervalMs: 24 * 60 * 60 * 1000,
  signatureConfigured: false,
  signatureVerifier: null
} as const

export type ForkReleaseConfig = {
  readonly product: string
  readonly channel: string
  readonly target: string
  readonly repository: string
  readonly checkIntervalMs: number
  readonly signatureConfigured: boolean
  readonly signatureVerifier: ForkManifestVerifier | null
}

/** Detached signature over the manifest's original bytes. Only injected by tests, never by remote data. */
export type ForkManifestVerifier = {
  verify(manifestBytes: Uint8Array, signature: Uint8Array): Promise<boolean>
}

export function forkFeedOptions(tag: string): ReturnType<typeof getGenericUpdateFeedOptions> {
  const options = getGenericUpdateFeedOptions(
    `https://github.com/${FORK_RELEASE_REPOSITORY}/releases/download/${encodeURIComponent(tag)}`
  )
  // The fork's channel lives in the manifest, never in the native updater's feed config.
  if (options.channel) {
    const { channel: _channel, ...rest } = options
    return rest
  }
  return options
}

export function getForkReleaseConfig(
  overrides: Partial<ForkReleaseConfig> = {}
): ForkReleaseConfig {
  return { ...FORK_RELEASE_CONFIG, ...overrides }
}
