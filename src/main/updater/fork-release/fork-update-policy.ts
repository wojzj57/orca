import { createHash } from 'node:crypto'
import {
  compareForkBVersions,
  isForkBVersion,
  parseForkBVersion
} from '../../../shared/updater/fork-release-update-policy'
import { forkChecksumsLine, type ForkReleaseManifest } from './fork-release-manifest'
import type { ForkReleaseArtifacts, ForkReleaseCandidate } from './fork-update-source'
import type { ForkReleaseConfig } from './fork-release-config'

export type ForkUpdateDecision =
  | { kind: 'manual'; candidate: ForkReleaseCandidate; reason: 'unsigned' }
  | { kind: 'offer'; candidate: ForkReleaseCandidate; manifest: ForkReleaseManifest }
  | { kind: 'none' }

export type ForkUpdateTrustFailure =
  | 'signature-unconfigured'
  | 'signature-missing'
  | 'signature-invalid'
  | 'binding-mismatch'
  | 'candidate-invalid'

export type ForkUpdateTrustResult =
  | { ok: true; manifest: ForkReleaseManifest }
  | { ok: false; reason: ForkUpdateTrustFailure }

/** One process-lifetime candidate: source, tag, verified manifest bytes and artifact digest are inseparable. */
export type ForkTrustedCandidate = {
  candidate: ForkReleaseCandidate
  manifest: ForkReleaseManifest
  manifestBytes: Uint8Array
  signature: Uint8Array
  checksums: string
  feedUrl: string
}

export function selectForkUpdateCandidate(
  candidates: readonly ForkReleaseCandidate[],
  currentVersion: string
): ForkReleaseCandidate | null {
  if (!isForkBVersion(currentVersion)) {
    return null
  }
  let best: ForkReleaseCandidate | null = null
  for (const candidate of candidates) {
    if (
      candidate.draft ||
      candidate.prerelease ||
      !candidate.published ||
      !parseForkBVersion(candidate.version) ||
      candidate.tag !== `v${candidate.version}`
    ) {
      continue
    }
    const comparison = compareForkBVersions(currentVersion, candidate.version)
    if (comparison === null || comparison >= 0) {
      continue
    }
    if (
      best === null ||
      (compareForkBVersions(best.version, candidate.version) ?? Number.NaN) < 0
    ) {
      best = candidate
    }
  }
  return best
}

/** Local config owns trust; remote fields cannot enable or downgrade it. */
export async function verifyForkUpdateArtifacts(
  artifacts: ForkReleaseArtifacts,
  config: ForkReleaseConfig
): Promise<ForkUpdateTrustResult> {
  const { candidate, manifest, manifestBytes, signature, checksums } = artifacts
  const verifier = config.signatureVerifier
  if (!config.signatureConfigured || !verifier) {
    return { ok: false, reason: 'signature-unconfigured' }
  }
  if (!signature || !(await verifier.verify(manifestBytes, signature))) {
    return { ok: false, reason: signature ? 'signature-invalid' : 'signature-missing' }
  }
  const bound =
    manifest.tag === candidate.tag &&
    manifest.version === candidate.version &&
    manifest.releaseUrl === candidate.htmlUrl &&
    checksums === forkChecksumsLine(manifest) &&
    candidate.assets.some(
      (asset) =>
        asset.name === manifest.installerName &&
        asset.size === manifest.installerSize &&
        asset.browserDownloadUrl === manifest.installerUrl
    )
  if (!bound) {
    return { ok: false, reason: 'binding-mismatch' }
  }
  return { ok: true, manifest }
}

export async function resolveForkUpdateDecision(
  candidates: readonly ForkReleaseCandidate[],
  currentVersion: string,
  config: ForkReleaseConfig,
  fetchArtifacts: (candidate: ForkReleaseCandidate) => Promise<ForkReleaseArtifacts | null>
): Promise<ForkUpdateDecision> {
  const candidate = selectForkUpdateCandidate(candidates, currentVersion)
  if (!candidate) {
    return { kind: 'none' }
  }
  if (!config.signatureConfigured || !config.signatureVerifier) {
    return { kind: 'manual', candidate, reason: 'unsigned' }
  }
  const artifacts = await fetchArtifacts(candidate)
  if (!artifacts) {
    return { kind: 'none' }
  }
  const trust = await verifyForkUpdateArtifacts(artifacts, config)
  if (!trust.ok) {
    return { kind: 'none' }
  }
  return { kind: 'offer', candidate, manifest: trust.manifest }
}

/** The exact verified identity a cached installer must match before any download or install. */
export type ForkArtifactIdentity = {
  tag: string
  feedUrl: string
  installerSha512: string
  installerSha256: string
  installerSize: number
  manifestSha256: string
  protocol: number | null
}

export function forkArtifactIdentity(candidate: ForkTrustedCandidate): ForkArtifactIdentity {
  return {
    tag: candidate.manifest.tag,
    feedUrl: candidate.feedUrl,
    installerSha512: candidate.manifest.installerSha512,
    installerSha256: candidate.manifest.installerSha256,
    installerSize: candidate.manifest.installerSize,
    manifestSha256: createHash('sha256').update(candidate.manifestBytes).digest('hex'),
    protocol: candidate.manifest.daemonProtocolVersion
  }
}

export function matchesForkArtifactIdentity(
  identity: ForkArtifactIdentity,
  candidate: ForkTrustedCandidate
): boolean {
  const expected = forkArtifactIdentity(candidate)
  return (
    identity.tag === expected.tag &&
    identity.feedUrl === expected.feedUrl &&
    identity.installerSha512 === expected.installerSha512 &&
    identity.installerSha256 === expected.installerSha256 &&
    identity.installerSize === expected.installerSize &&
    identity.manifestSha256 === expected.manifestSha256 &&
    identity.protocol === expected.protocol
  )
}
