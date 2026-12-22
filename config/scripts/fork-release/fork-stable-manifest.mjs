// Internal manifest v1 for the fork's b-series Windows x64 releases: build-side generation and verification.

import { createHash, createSign, createVerify, generateKeyPairSync } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse as parseYaml, stringify } from 'yaml'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_B_TRUSTED_ASSETS,
  FORK_CHECKSUMS_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_REPOSITORY,
  FORK_SIGNATURE_NAME,
  assertBuildEvidence,
  parseReleaseTag
} from './fork-release-policy.mjs'
import { assertUtcReleaseDate } from './fork-build-contract.mjs'

export {
  FORK_B_PUBLIC_ASSETS,
  FORK_B_TRUSTED_ASSETS,
  FORK_CHECKSUMS_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_SIGNATURE_NAME
}

export const FORK_MANIFEST_VERSION = 1
export const FORK_MANIFEST_PRODUCT = 'com.wojzj57.orca'
export const FORK_MANIFEST_CHANNEL = 'stable'
export const FORK_MANIFEST_TARGET = 'win32-x64'

const SHA_PATTERN = /^[a-f0-9]{40}$/
const HASH_PATTERN = /^[a-f0-9]{64}$/
const BASE64_SHA512_PATTERN = /^[A-Za-z0-9+/]{86}==$/
const DAEMON_COMPATIBILITY_CONTRACT = resolve(
  import.meta.dirname,
  '../../../src/shared/remote-runtime/orcad-distribution/local-build-compatibility-contract.json'
)

function fail(message) {
  throw new Error(message)
}

export function formatChecksums(name, sha256) {
  return `${sha256}  ${name}\n`
}

export function readDaemonProtocolVersion(contractPath = DAEMON_COMPATIBILITY_CONTRACT) {
  const value = JSON.parse(readFileSync(contractPath, 'utf8')).daemonProtocolVersion
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('The local daemon compatibility contract has no valid protocol version.')
  }
  return value
}

/** Digests always come from the final installer bytes, never from another release's metadata. */
export function digestInstaller(bytes) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    fail('Installer bytes are required.')
  }
  const buffer = Buffer.from(bytes)
  if (buffer.length === 0) {
    fail('Installer bytes must not be empty.')
  }
  return {
    bytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    sha512: createHash('sha512').update(buffer).digest('base64')
  }
}

/**
 * Produces the exact bytes of every b asset (except the external signature) from one installer buffer.
 * A signature is generated only when an injected test signing implementation is supplied.
 */
export function buildStableManifestAssets({
  tag,
  version,
  commit,
  sourceTag,
  installer,
  releaseDate = new Date().toISOString(),
  daemonProtocolVersion = readDaemonProtocolVersion(),
  signer
}) {
  const parsed = parseReleaseTag(tag)
  const source = parseReleaseTag(sourceTag)
  if (
    !parsed ||
    parsed.lane !== 'b' ||
    parsed.version !== version ||
    !source ||
    source.lane !== 'a' ||
    source.baseVersion !== parsed.baseVersion ||
    !SHA_PATTERN.test(commit ?? '')
  ) {
    fail(
      'A b manifest requires a b tag, its version, an a source on the same base and a full commit.'
    )
  }
  assertUtcReleaseDate(releaseDate)
  if (!Number.isSafeInteger(daemonProtocolVersion) || daemonProtocolVersion <= 0) {
    fail('Manifest vendor.daemonProtocolVersion must be a positive integer.')
  }
  const digest = digestInstaller(installer)
  const manifest = {
    version,
    files: [
      {
        url: FORK_INSTALLER_NAME,
        sha512: digest.sha512,
        size: digest.bytes
      }
    ],
    path: FORK_INSTALLER_NAME,
    sha512: digest.sha512,
    releaseDate,
    vendor: {
      daemonProtocolVersion,
      fork: {
        schemaVersion: FORK_MANIFEST_VERSION,
        product: FORK_MANIFEST_PRODUCT,
        channel: FORK_MANIFEST_CHANNEL,
        target: FORK_MANIFEST_TARGET,
        sourceTag,
        sourceCommit: commit,
        installerSha256: digest.sha256
      }
    }
  }
  const manifestBytes = Buffer.from(`${stringify(manifest)}`, 'utf8')
  const assets = {
    [FORK_INSTALLER_NAME]: Buffer.from(installer),
    [FORK_MANIFEST_NAME]: manifestBytes,
    [FORK_CHECKSUMS_NAME]: Buffer.from(formatChecksums(FORK_INSTALLER_NAME, digest.sha256), 'utf8')
  }
  if (signer) {
    if (typeof signer !== 'function') {
      fail('A signer must be an injected function.')
    }
    const signature = signer(manifestBytes)
    if (!Buffer.isBuffer(signature) && !(signature instanceof Uint8Array)) {
      fail('The injected signer must return signature bytes.')
    }
    assets[FORK_SIGNATURE_NAME] = Buffer.from(signature)
  }
  return { assets, manifestBytes, digest }
}

/** Stable YAML with LF endings, exact top-level keys and no extra file entries. */
export function parseStableManifest(text) {
  if (typeof text !== 'string' || !text.endsWith('\n') || text.includes('\r')) {
    fail('Manifest must be UTF-8 YAML ending in LF without CR.')
  }
  let manifest
  try {
    manifest = parseYaml(text)
  } catch {
    fail('Manifest is not valid YAML.')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    fail('Manifest must be a YAML mapping.')
  }
  const keys = Object.keys(manifest)
  const expectedKeys = ['version', 'files', 'path', 'sha512', 'releaseDate', 'vendor']
  if (keys.length !== expectedKeys.length || expectedKeys.some((key) => !keys.includes(key))) {
    fail('Manifest has unexpected or missing top-level keys.')
  }
  if (Array.isArray(manifest.files) !== true || manifest.files.length !== 1) {
    fail('Manifest must have exactly one files entry.')
  }
  const [file] = manifest.files
  if (!file || typeof file !== 'object' || Array.isArray(file)) {
    fail('Manifest files[0] must be a mapping.')
  }
  const fileKeys = Object.keys(file)
  if (
    fileKeys.length !== 3 ||
    !fileKeys.includes('url') ||
    !fileKeys.includes('sha512') ||
    !fileKeys.includes('size')
  ) {
    fail('Manifest files[0] must carry exactly url, sha512 and size.')
  }
  const vendor = manifest.vendor
  if (!vendor || typeof vendor !== 'object' || Array.isArray(vendor)) {
    fail('Manifest vendor must be a mapping.')
  }
  const fork = vendor.fork
  if (!fork || typeof fork !== 'object' || Array.isArray(fork)) {
    fail('Manifest vendor.fork must be a mapping.')
  }
  const forkKeys = Object.keys(fork)
  const expectedForkKeys = [
    'schemaVersion',
    'product',
    'channel',
    'target',
    'sourceTag',
    'sourceCommit',
    'installerSha256'
  ]
  if (
    Object.keys(vendor).some((key) => !['daemonProtocolVersion', 'fork'].includes(key)) ||
    forkKeys.length !== expectedForkKeys.length ||
    expectedForkKeys.some((key) => !forkKeys.includes(key))
  ) {
    fail('Manifest vendor has unexpected or missing keys.')
  }
  return { manifest, file, fork }
}

/** Verifies a complete asset set against the build's identity and the final installer bytes. */
export function verifyStableManifestAssets({
  assets,
  tag,
  version,
  commit,
  sourceTag,
  evidence,
  verifier,
  sourceProvider = 'github'
}) {
  if (typeof sourceProvider === 'function') {
    // Injected providers may resolve the same asset set from a different host; they cannot relax a check.
    sourceProvider({ tag, version, commit, sourceTag })
  } else if (!['github', 'own-service'].includes(sourceProvider)) {
    fail('Unknown update source provider.')
  }
  const parsed = parseReleaseTag(tag)
  const source = parseReleaseTag(sourceTag)
  if (
    !parsed ||
    parsed.lane !== 'b' ||
    parsed.version !== version ||
    !source ||
    source.lane !== 'a' ||
    source.baseVersion !== parsed.baseVersion ||
    !SHA_PATTERN.test(commit ?? '')
  ) {
    fail(
      'A b manifest requires a b tag, its version, an a source on the same base and a full commit.'
    )
  }
  if (!assets || typeof assets !== 'object' || Array.isArray(assets)) {
    fail('Missing b asset set.')
  }
  const names = Object.keys(assets).sort()
  const trusted = typeof verifier === 'function'
  const expected = (trusted ? FORK_B_TRUSTED_ASSETS : FORK_B_PUBLIC_ASSETS).slice().sort()
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    fail('The b asset set has unexpected or missing files.')
  }
  for (const name of names) {
    if (!Buffer.isBuffer(assets[name]) && !(assets[name] instanceof Uint8Array)) {
      fail(`Asset ${name} is not a byte buffer.`)
    }
  }
  const installer = Buffer.from(assets[FORK_INSTALLER_NAME])
  const digest = digestInstaller(installer)
  if (evidence !== undefined) {
    assertBuildEvidence({
      evidence,
      tag,
      version,
      commit,
      sha256: digest.sha256,
      bytes: digest.bytes
    })
  }
  const manifestText = Buffer.from(assets[FORK_MANIFEST_NAME]).toString('utf8')
  const { manifest, file, fork } = parseStableManifest(manifestText)
  if (manifest.version !== version || manifest.path !== FORK_INSTALLER_NAME) {
    fail('Manifest version or path does not match the b release.')
  }
  if (file.url !== FORK_INSTALLER_NAME || file.size !== digest.bytes) {
    fail('Manifest files[0] url or size does not match the installer.')
  }
  if (
    !BASE64_SHA512_PATTERN.test(manifest.sha512) ||
    manifest.sha512 !== digest.sha512 ||
    file.sha512 !== digest.sha512
  ) {
    fail('Manifest sha512 does not match the final installer bytes.')
  }
  assertUtcReleaseDate(manifest.releaseDate)
  if (
    !Number.isSafeInteger(manifest.vendor.daemonProtocolVersion) ||
    manifest.vendor.daemonProtocolVersion <= 0
  ) {
    fail('Manifest vendor.daemonProtocolVersion must be a positive integer.')
  }
  if (fork.schemaVersion !== FORK_MANIFEST_VERSION || fork.product !== FORK_MANIFEST_PRODUCT) {
    fail('Manifest vendor.fork schemaVersion or product is wrong.')
  }
  if (fork.channel !== FORK_MANIFEST_CHANNEL || fork.target !== FORK_MANIFEST_TARGET) {
    fail('Manifest vendor.fork channel or target is wrong.')
  }
  if (fork.sourceTag !== sourceTag || fork.sourceCommit !== commit) {
    fail('Manifest vendor.fork does not bind the selected a source and commit.')
  }
  if (!HASH_PATTERN.test(fork.installerSha256) || fork.installerSha256 !== digest.sha256) {
    fail('Manifest vendor.fork.installerSha256 does not match the installer.')
  }
  if (
    Buffer.from(assets[FORK_CHECKSUMS_NAME]).toString('utf8') !==
    formatChecksums(FORK_INSTALLER_NAME, digest.sha256)
  ) {
    fail('SHA256SUMS does not match the final installer bytes.')
  }
  if (trusted) {
    // Verification consumes the manifest's exact original bytes; parsing and rewriting would break the signature.
    verifier(Buffer.from(assets[FORK_MANIFEST_NAME]), Buffer.from(assets[FORK_SIGNATURE_NAME]), {
      tag,
      version,
      commit,
      sourceTag
    })
  }
  return {
    tag,
    version,
    commit,
    sourceTag,
    bytes: digest.bytes,
    sha256: digest.sha256,
    sha512: digest.sha512,
    signaturesVerified: trusted
  }
}

/** Test-only detached signer/verifier pair; production trust is a local release configuration decision. */
export function createFixtureSignature() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    sign: (bytes) => createSign('RSA-SHA256').update(bytes).sign(privateKey),
    verify: (bytes, signature) => {
      if (!createVerify('RSA-SHA256').update(bytes).verify(publicKey, signature)) {
        fail('Manifest signature verification failed.')
      }
    }
  }
}

export function assertStableReleaseAssets(release, { tag, version, sha256, bytes, lane }) {
  const expected = lane === 'b' ? FORK_B_PUBLIC_ASSETS : [FORK_INSTALLER_NAME]
  const actual = (release.assets ?? []).map((asset) => asset.name).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected.slice().sort())) {
    fail(`Release ${tag} asset set does not match the ${lane}-lane publication contract.`)
  }
  for (const asset of release.assets ?? []) {
    if (asset.state !== 'uploaded') {
      fail(`Release ${tag} asset ${asset.name} is not uploaded.`)
    }
    const url =
      typeof asset.browser_download_url === 'string' ? new URL(asset.browser_download_url) : null
    if (
      !url ||
      url.origin !== 'https://github.com' ||
      url.pathname !==
        `/${FORK_REPOSITORY}/releases/download/${tag}/${encodeURIComponent(asset.name)}`
    ) {
      fail(`Release ${tag} asset ${asset.name} has an unexpected public download URL.`)
    }
    if (asset.name === FORK_INSTALLER_NAME) {
      if (asset.size !== bytes || asset.digest !== `sha256:${sha256}`) {
        fail(`Release ${tag} installer state, size, or digest differs from build evidence.`)
      }
    }
  }
  return { version, name: FORK_MANIFEST_NAME }
}
