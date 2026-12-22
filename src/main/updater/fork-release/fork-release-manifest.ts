import { createHash } from 'node:crypto'
import { parse } from 'yaml'
import {
  FORK_INSTALLER_NAME,
  FORK_RELEASE_CHANNEL,
  FORK_RELEASE_MANIFEST_SCHEMA_VERSION,
  FORK_RELEASE_PRODUCT,
  FORK_RELEASE_TARGET,
  getForkReleaseDownloadUrl,
  parseForkBVersion
} from '../../../shared/updater/fork-release-update-policy'
import { readManifestDaemonProtocolVersion } from '../../../shared/updater/daemon-protocol-downgrade'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'

const SHA512_BASE64 = /^[A-Za-z0-9+/]{86}==$/
const SHA256_HEX = /^[a-f0-9]{64}$/
const COMMIT_SHA = /^[a-f0-9]{40}$/
const SOURCE_A_TAG = /^v\d+\.\d+\.\d+-a[1-9]\d*$/
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/

export type ForkReleaseManifest = {
  version: string
  tag: string
  releaseUrl: string
  feedUrl: string
  installerUrl: string
  installerName: string
  installerSha512: string
  installerSha256: string
  installerSize: number
  sourceTag: string
  sourceCommit: string
  daemonProtocolVersion: number | null
  releaseDate: string
}

export type ForkManifestRejection =
  | 'unreadable'
  | 'version'
  | 'identity'
  | 'assets'
  | 'checksums'
  | 'binding'
  | 'protocol'
  | 'date'

export type ForkManifestResult =
  | { ok: true; manifest: ForkReleaseManifest }
  | { ok: false; reason: ForkManifestRejection }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function safeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

/** The manifest is parsed for identity only; trust comes from verifying its original bytes. */
export function parseForkReleaseManifest(bytes: Uint8Array): ForkManifestResult {
  let raw: unknown
  try {
    raw = parse(Buffer.from(bytes).toString('utf8'))
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  if (!isRecord(raw)) {
    return { ok: false, reason: 'unreadable' }
  }

  const version = raw.version
  if (typeof version !== 'string') {
    return { ok: false, reason: 'version' }
  }
  const parsedVersion = parseForkBVersion(version)
  if (!parsedVersion) {
    return { ok: false, reason: 'version' }
  }
  if (raw.path !== FORK_INSTALLER_NAME || !Array.isArray(raw.files) || raw.files.length !== 1) {
    return { ok: false, reason: 'assets' }
  }
  const file = raw.files[0]
  if (!isRecord(file) || file.url !== FORK_INSTALLER_NAME) {
    return { ok: false, reason: 'assets' }
  }
  const size = safeInteger(file.size)
  if (size === null) {
    return { ok: false, reason: 'assets' }
  }
  const sha512 = file.sha512
  const sha256 = file.sha256
  if (typeof sha512 !== 'string' || !SHA512_BASE64.test(sha512) || raw.sha512 !== sha512) {
    return { ok: false, reason: 'checksums' }
  }
  if (sha256 !== undefined && (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256))) {
    return { ok: false, reason: 'checksums' }
  }
  // js-yaml (used by electron-updater) parses unquoted timestamps as Date; yaml.parse keeps a string.
  const releaseDate = raw.releaseDate
  const releaseDateText =
    typeof releaseDate === 'string'
      ? releaseDate
      : releaseDate instanceof Date && !Number.isNaN(releaseDate.getTime())
        ? releaseDate.toISOString()
        : null
  if (
    !releaseDateText ||
    !ISO_UTC.test(releaseDateText) ||
    Number.isNaN(Date.parse(releaseDateText))
  ) {
    return { ok: false, reason: 'date' }
  }

  const vendor = raw.vendor
  if (!isRecord(vendor) || !isRecord(vendor.fork)) {
    return { ok: false, reason: 'binding' }
  }
  const daemonProtocolVersion = readManifestDaemonProtocolVersion(raw)
  if (daemonProtocolVersion === null || daemonProtocolVersion < PROTOCOL_VERSION) {
    return { ok: false, reason: 'protocol' }
  }
  const fork = vendor.fork
  const sourceTag = fork.sourceTag
  const sourceCommit = fork.sourceCommit
  const installerSha256 = fork.installerSha256
  if (
    fork.schemaVersion !== FORK_RELEASE_MANIFEST_SCHEMA_VERSION ||
    fork.product !== FORK_RELEASE_PRODUCT ||
    fork.channel !== FORK_RELEASE_CHANNEL ||
    fork.target !== FORK_RELEASE_TARGET ||
    typeof sourceTag !== 'string' ||
    !SOURCE_A_TAG.test(sourceTag) ||
    typeof sourceCommit !== 'string' ||
    !COMMIT_SHA.test(sourceCommit) ||
    typeof installerSha256 !== 'string' ||
    !SHA256_HEX.test(installerSha256)
  ) {
    return { ok: false, reason: 'binding' }
  }
  const sourceBase = sourceTag.match(/^v(\d+\.\d+\.\d+)-a/)?.[1]
  if (sourceBase !== parsedVersion.baseVersion) {
    return { ok: false, reason: 'identity' }
  }

  const tag = parsedVersion.tag
  return {
    ok: true,
    manifest: {
      version,
      tag,
      releaseUrl: `https://github.com/wojzj57/orca/releases/tag/${tag}`,
      feedUrl: getForkReleaseDownloadUrl(tag, ''),
      installerUrl: getForkReleaseDownloadUrl(tag, FORK_INSTALLER_NAME),
      installerName: FORK_INSTALLER_NAME,
      installerSha512: sha512,
      installerSha256,
      installerSize: size,
      sourceTag,
      sourceCommit,
      daemonProtocolVersion,
      releaseDate: releaseDateText
    }
  }
}

export function forkChecksumsLine(manifest: ForkReleaseManifest): string {
  return `${manifest.installerSha256}  ${manifest.installerName}\n`
}

export function sha512FromInstaller(bytes: Uint8Array): string {
  return createHash('sha512').update(bytes).digest('base64')
}

export function sha256FromInstaller(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}
