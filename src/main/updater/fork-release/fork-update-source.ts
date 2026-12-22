import { net } from 'electron'
import { fetchGitHubPublicApiJson } from '../../github/api/github-release-fetch'
import {
  FORK_RELEASE_REPOSITORY,
  FORK_UPDATE_CHECKSUMS_NAME,
  FORK_UPDATE_MANIFEST_NAME,
  FORK_UPDATE_MANIFEST_SIGNATURE_NAME,
  getForkReleaseDownloadUrl,
  getForkReleaseUrl,
  parseForkBVersion
} from '../../../shared/updater/fork-release-update-policy'
import { parseForkReleaseManifest, type ForkReleaseManifest } from './fork-release-manifest'
import type { ForkManifestVerifier } from './fork-release-config'

export type ForkReleaseCandidate = {
  tag: string
  version: string
  published: boolean
  prerelease: boolean
  draft: boolean
  assets: readonly { name: string; size: number; browserDownloadUrl: string }[]
  htmlUrl: string
}

export type ForkReleaseArtifacts = {
  candidate: ForkReleaseCandidate
  manifest: ForkReleaseManifest
  manifestBytes: Uint8Array
  signature: Uint8Array | null
  checksums: string
}

export type ForkReleaseLookup = { candidates: ForkReleaseCandidate[]; error?: string }

/** Source discovery and asset retrieval only. Trust is decided by the strategy from local config. */
export type ForkUpdateSource = {
  listReleases(): Promise<ForkReleaseLookup>
  fetchReleaseArtifacts(candidate: ForkReleaseCandidate): Promise<ForkReleaseArtifacts | null>
}

type GitHubReleaseAsset = {
  name?: unknown
  size?: unknown
  browser_download_url?: unknown
  digest?: unknown
  state?: unknown
}

type GitHubRelease = {
  tag_name?: unknown
  draft?: unknown
  prerelease?: unknown
  published_at?: unknown
  html_url?: unknown
  assets?: unknown
}

function isPublicRelease(value: unknown): value is GitHubRelease & { tag_name: string } {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const release: GitHubRelease = value
  return (
    typeof release.tag_name === 'string' &&
    release.draft === false &&
    release.prerelease === false &&
    parseForkBVersion(release.tag_name.replace(/^v/, '')) !== null
  )
}

function toCandidate(release: GitHubRelease & { tag_name: string }): ForkReleaseCandidate {
  const assets = Array.isArray(release.assets) ? release.assets : []
  return {
    tag: release.tag_name,
    version: release.tag_name.replace(/^v/, ''),
    published: true,
    draft: false,
    prerelease: false,
    // The only link the client may open: derived from local config and the verified b tag, never remote html_url.
    htmlUrl: getForkReleaseUrl(release.tag_name),
    assets: assets.flatMap((asset: GitHubReleaseAsset) =>
      typeof asset.name === 'string' &&
      typeof asset.size === 'number' &&
      typeof asset.browser_download_url === 'string'
        ? [{ name: asset.name, size: asset.size, browserDownloadUrl: asset.browser_download_url }]
        : []
    )
  }
}

function assetUrl(candidate: ForkReleaseCandidate, name: string): string | null {
  const asset = candidate.assets.find((entry) => entry.name === name)
  if (!asset) {
    return null
  }
  const expected = getForkReleaseDownloadUrl(candidate.tag, name)
  return asset.browserDownloadUrl === expected ? asset.browserDownloadUrl : null
}

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const response = await net.fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return bytes.byteLength <= 512 * 1024 ? bytes : null
  } catch {
    return null
  }
}

export class GitHubForkUpdateSource implements ForkUpdateSource {
  constructor(
    private readonly verifier: ForkManifestVerifier | null,
    private readonly fetchJson: (url: string) => Promise<unknown> = (url) =>
      fetchGitHubPublicApiJson(url, { errorLabel: 'fork release' })
  ) {}

  async listReleases(): Promise<ForkReleaseLookup> {
    try {
      const payload = await this.fetchJson(
        `https://api.github.com/repos/${FORK_RELEASE_REPOSITORY}/releases?per_page=100`
      )
      if (!Array.isArray(payload)) {
        return { candidates: [], error: 'Unreadable release list' }
      }
      return {
        candidates: payload.filter(isPublicRelease).map(toCandidate)
      }
    } catch (error) {
      return { candidates: [], error: String((error as Error)?.message ?? error) }
    }
  }

  async fetchReleaseArtifacts(
    candidate: ForkReleaseCandidate
  ): Promise<ForkReleaseArtifacts | null> {
    const manifestUrl = assetUrl(candidate, FORK_UPDATE_MANIFEST_NAME)
    if (!manifestUrl) {
      return null
    }
    const manifestBytes = await fetchBytes(manifestUrl)
    if (!manifestBytes) {
      return null
    }
    const parsed = parseForkReleaseManifest(manifestBytes)
    if (!parsed.ok || parsed.manifest.tag !== candidate.tag) {
      return null
    }
    const checksumsUrl = assetUrl(candidate, FORK_UPDATE_CHECKSUMS_NAME)
    if (!checksumsUrl) {
      return null
    }
    const checksumBytes = await fetchBytes(checksumsUrl)
    if (!checksumBytes) {
      return null
    }
    const checksums = Buffer.from(checksumBytes).toString('utf8')
    if (checksums !== `${parsed.manifest.installerSha256}  ${parsed.manifest.installerName}\n`) {
      return null
    }
    let signature: Uint8Array | null = null
    if (this.verifier) {
      const signatureUrl = assetUrl(candidate, FORK_UPDATE_MANIFEST_SIGNATURE_NAME)
      if (!signatureUrl) {
        return null
      }
      signature = await fetchBytes(signatureUrl)
      if (!signature) {
        return null
      }
    }
    return { candidate, manifest: parsed.manifest, manifestBytes, signature, checksums }
  }
}
