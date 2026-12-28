// Pure offline rollback-package contract: source, version, signature and completeness gates.
// Every check is fail-closed; no network, no trust switch and no "best effort" acceptance.

import { createHash } from 'node:crypto'
import {
  FORK_APP_ID,
  OFFICIAL_APP_ID,
  ORCAB_DISPLAY_NAME,
  isForkBuildVersion,
  releaseLane
} from './windows-install-registry.mjs'

export const OFFICIAL_FEED_ORIGIN = 'https://github.com'
export const OFFICIAL_REPOSITORY = 'stablyai/orca'
export const OFFICIAL_PUBLISHER_NAME = 'Lovecast Inc. d/b/a Stably AI'
// PE product metadata and the Authenticode signer are distinct facts: either one alone cannot
// prove the baseline came from the exact official release asset.
export const OFFICIAL_PE_COMPANY_NAME = 'stablyai'
export const OFFICIAL_PE_PRODUCT_NAME = 'Orca'
export const OFFICIAL_AUTHENTICODE_PUBLISHER = 'SignPath Foundation'
export const FORK_REPOSITORY = 'wojzj57/orca'
export const FORK_INSTALLER_NAME = 'orca-windows-setup.exe'
export const SHA256_PATTERN = /^[a-f0-9]{64}$/
export const SIGNATURE_STATES = ['signed', 'unsigned', 'unknown']
export const PACKAGE_KINDS = ['officialBaseline', 'verifiedFork', 'unknown']

const UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function isUtcMillis(value) {
  return (
    typeof value === 'string' &&
    UTC_MILLIS.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString() === value
  )
}

export function packageProduct(kind) {
  if (kind === 'officialBaseline') {
    return OFFICIAL_APP_ID
  }
  if (kind === 'verifiedFork') {
    return FORK_APP_ID
  }
  return null
}

export function expectedOrigin(kind) {
  return kind === 'officialBaseline' ? OFFICIAL_FEED_ORIGIN : OFFICIAL_FEED_ORIGIN
}

export function expectedRepository(kind) {
  if (kind === 'officialBaseline') {
    return OFFICIAL_REPOSITORY
  }
  if (kind === 'verifiedFork') {
    return FORK_REPOSITORY
  }
  return null
}

/** Official rollback uses the official name and the official source; never a fork asset. */
export function expectedDisplayName(kind) {
  return kind === 'verifiedFork' ? ORCAB_DISPLAY_NAME : 'Orca'
}

/** The baseline must be the exact version and architecture of the original official install. */
export function collectOfficialBaselineIdentityProblems({
  pkg,
  installedVersion,
  installedArch = 'win32-x64',
  currentVersion
} = {}) {
  const problems = []
  if (!isRecord(pkg)) {
    return ['Missing official baseline package.']
  }
  if (pkg.kind !== 'officialBaseline') {
    problems.push('The official baseline must not be a fork package or a builder byproduct.')
  }
  if (installedVersion != null && pkg.version !== installedVersion) {
    problems.push(
      `Baseline version ${pkg.version} is not the installed official version ${installedVersion}.`
    )
  }
  if (installedVersion != null && releaseLane(installedVersion) !== 'official') {
    problems.push('The installed official version has no official release shape.')
  }
  if (currentVersion != null && pkg.version === currentVersion) {
    problems.push('The official baseline must not be the version currently installed.')
  }
  if (pkg.arch !== installedArch) {
    problems.push(`Baseline architecture ${pkg.arch} is not ${installedArch}.`)
  }
  // A "latest" pointer, a fork installer or an example release is not an immutable baseline.
  if (pkg.tag == null || !/^v\d+\.\d+\.\d+$/.test(pkg.tag)) {
    problems.push('The baseline must name an exact official release tag, not latest.')
  }
  if (
    typeof pkg.source !== 'string' ||
    pkg.source !==
      `https://github.com/${OFFICIAL_REPOSITORY}/releases/download/${pkg.tag}/${FORK_INSTALLER_NAME}`
  ) {
    problems.push('The baseline must be pinned to that exact official release asset.')
  }
  if (
    pkg.manifestSha512 == null ||
    pkg.manifestSize == null ||
    !Number.isSafeInteger(pkg.manifestDaemonProtocolVersion) ||
    pkg.manifestDaemonProtocolVersion <= 0
  ) {
    problems.push(
      'The baseline must fix official latest.yml version, sha512, size and daemonProtocolVersion evidence.'
    )
  }
  if (pkg.apiDigest !== `sha256:${pkg.sha256}`) {
    problems.push('The official asset digest must match the fixed installer SHA-256.')
  }
  if (pkg.signature !== 'signed') {
    problems.push('The official baseline must carry the official publisher signature.')
  }
  if (pkg.publisher !== OFFICIAL_PUBLISHER_NAME) {
    problems.push(`The baseline publisher must be ${OFFICIAL_PUBLISHER_NAME}.`)
  }
  if (
    pkg.peCompanyName !== OFFICIAL_PE_COMPANY_NAME ||
    pkg.peProductName !== OFFICIAL_PE_PRODUCT_NAME
  ) {
    problems.push(
      'The baseline PE CompanyName/ProductName do not match the official product metadata.'
    )
  }
  if (pkg.peFileVersion !== pkg.version || pkg.peProductVersion !== pkg.version) {
    problems.push(
      'The baseline PE FileVersion/ProductVersion do not match its exact official version.'
    )
  }
  if (pkg.authenticodePublisher !== OFFICIAL_AUTHENTICODE_PUBLISHER) {
    problems.push('The baseline Authenticode signer is not the official release signer.')
  }
  if (pkg.signatureValid !== true) {
    problems.push('The baseline Authenticode signature is not valid.')
  }
  return problems
}

export function sha256Of(bytes) {
  if (typeof bytes !== 'string' && !Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new Error('Offline package bytes are required.')
  }
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex')
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkPackageOrigin(pkg, kind, problems) {
  const origin = expectedOrigin(kind)
  const repository = expectedRepository(kind)
  if (typeof pkg.source === 'string' && origin) {
    let url
    try {
      url = new URL(pkg.source)
    } catch {
      problems.push('The offline package source is not a URL.')
    }
    if (url) {
      if (url.origin !== origin || url.protocol !== 'https:' || url.port) {
        problems.push(`The offline package source is not ${origin} over plain HTTPS.`)
      }
      if (repository && !url.pathname.startsWith(`/${repository}/`)) {
        problems.push(`The offline package source is not from ${repository}.`)
      }
    }
  } else {
    problems.push('The offline package has no trusted source URL.')
  }
  if (repository && pkg.repository !== repository) {
    problems.push(`The offline package repository is ${pkg.repository}, expected ${repository}.`)
  }
  if (pkg.origin != null && pkg.origin !== origin) {
    problems.push(`The offline package origin is ${pkg.origin}, expected ${origin}.`)
  }
}

function checkExpectedPackage(pkg, kind, product, expected, problems) {
  if (expected.version != null && pkg.version !== expected.version) {
    problems.push(`The offline package version is ${pkg.version}, expected ${expected.version}.`)
  }
  if (expected.kind != null && kind !== expected.kind) {
    problems.push(`The offline package kind is ${kind}, expected ${expected.kind}.`)
  }
  if (expected.product != null && product !== expected.product) {
    problems.push(`The offline package product ${product} does not match ${expected.product}.`)
  }
  if (expected.sha256 != null && pkg.sha256 !== expected.sha256) {
    problems.push('The offline package SHA-256 differs from the recorded evidence.')
  }
  if (expected.bytes != null && pkg.bytes !== expected.bytes) {
    problems.push('The offline package size differs from the recorded evidence.')
  }
  if (expected.displayName != null && expectedDisplayName(kind) !== expected.displayName) {
    problems.push('The offline package display name does not match its official/fork identity.')
  }
}

function checkInstallerBytes(pkg, kind, bytes, signature, verifier, problems) {
  if (bytes !== undefined) {
    const digest = sha256Of(bytes)
    if (digest !== pkg.sha256) {
      problems.push('Offline installer bytes do not match the recorded SHA-256.')
    }
    const size =
      Buffer.isBuffer(bytes) || bytes instanceof Uint8Array
        ? bytes.length
        : Buffer.byteLength(bytes)
    if (size !== pkg.bytes) {
      problems.push('Offline installer bytes do not match the recorded size.')
    }
  } else {
    problems.push('Offline installer bytes were not supplied for verification.')
  }
  if (kind === 'officialBaseline') {
    if (typeof verifier !== 'function') {
      problems.push('Official rollback requires a signature verifier.')
    } else if (signature === undefined || signature === null) {
      problems.push('Official rollback package signature is missing.')
    } else {
      try {
        if (verifier(bytes, signature, pkg) !== true) {
          problems.push('Official rollback package signature verification failed.')
        }
      } catch (error) {
        problems.push(`Official rollback package signature verification failed: ${error.message}`)
      }
    }
  } else if (signature !== undefined && signature !== null) {
    problems.push('An unsigned fork package must not carry an unverified signature blob.')
  }
}

/**
 * Verifies a rollback package's provenance and integrity without relaxing signature checks.
 * Official packages must carry the official publisher signature; fork packages must carry the
 * exact unsigned status this fork's release pipeline publishes, plus its SHA-256 evidence.
 */
export function verifyOfflinePackage({
  pkg,
  bytes,
  signature,
  verifier,
  expected = {},
  now = () => Date.now()
} = {}) {
  const problems = []
  if (!isRecord(pkg)) {
    return { ok: false, problems: ['Missing offline package record.'] }
  }
  const kind = pkg.kind
  if (!PACKAGE_KINDS.includes(kind) || kind === 'unknown') {
    problems.push('The offline package has no known, trusted kind.')
  }
  const product = packageProduct(kind)
  if (product && pkg.product !== product) {
    problems.push(`Package product ${pkg.product} does not match ${product}.`)
  }
  if (pkg.installerName !== FORK_INSTALLER_NAME) {
    problems.push(`Unexpected installer name ${pkg.installerName}.`)
  }
  if (!SHA256_PATTERN.test(pkg.sha256 ?? '')) {
    problems.push('The offline package has no valid SHA-256 evidence.')
  }
  if (!Number.isSafeInteger(pkg.bytes) || pkg.bytes <= 0) {
    problems.push('The offline package has no valid byte size.')
  }
  if (!isUtcMillis(pkg.capturedAt)) {
    problems.push('The offline package has no valid capture time.')
  } else if (Date.parse(pkg.capturedAt) > now() + 60_000) {
    problems.push('The offline package capture time is in the future.')
  }
  checkPackageOrigin(pkg, kind, problems)
  checkExpectedPackage(pkg, kind, product, expected, problems)

  const lane = releaseLane(pkg.version)
  if (kind === 'officialBaseline' && lane !== 'official') {
    problems.push('An official baseline must carry an official version.')
  }
  if (kind === 'verifiedFork' && !isForkBuildVersion(pkg.version)) {
    problems.push('A verified fork package must carry an a/b fork version.')
  }
  if (kind === 'officialBaseline' && pkg.signature !== 'signed') {
    problems.push('An official rollback package must be publisher-signed.')
  }
  if (kind === 'verifiedFork' && pkg.signature !== 'unsigned') {
    problems.push(
      'A fork package from this pipeline must be explicitly unsigned; signature checks cannot be relaxed.'
    )
  }
  if (!SIGNATURE_STATES.includes(pkg.signature) || pkg.signature === 'unknown') {
    problems.push('The offline package signature status is unknown.')
  }

  checkInstallerBytes(pkg, kind, bytes, signature, verifier, problems)
  return { ok: problems.length === 0, problems }
}

/**
 * The two long-lived rollback packages: the first official installer/snapshot and the last
 * verified personal build. Both must verify before a replacement can destroy the live install.
 */
export function collectRollbackInventoryProblems({
  packages,
  currentVersion,
  installedVersion,
  installedArch,
  requiredKinds = ['officialBaseline', 'verifiedFork']
} = {}) {
  const problems = []
  if (!Array.isArray(packages)) {
    return ['No offline rollback inventory was supplied.']
  }
  const byKind = new Map()
  for (const pkg of packages) {
    if (!isRecord(pkg) || !['officialBaseline', 'verifiedFork'].includes(pkg.kind)) {
      problems.push('Rollback inventory contains an unknown package kind.')
      continue
    }
    if (byKind.has(pkg.kind)) {
      problems.push(`More than one ${pkg.kind} rollback package exists.`)
    }
    if (pkg.verified !== true) {
      problems.push(`Rollback package ${pkg.kind} is not an offline-verified fixed copy.`)
    }
    if (pkg.kind === 'officialBaseline') {
      problems.push(
        ...collectOfficialBaselineIdentityProblems({
          pkg,
          installedVersion: installedVersion ?? pkg.installedVersion,
          installedArch,
          currentVersion
        })
      )
    }
    byKind.set(pkg.kind, pkg)
  }
  for (const kind of requiredKinds) {
    if (!byKind.has(kind)) {
      problems.push(`Missing long-lived ${kind} rollback package.`)
    }
  }
  const previous = byKind.get('verifiedFork')
  if (previous) {
    if (releaseLane(previous.version) !== 'b') {
      problems.push('The retained personal build must be a verified b release.')
    }
    if (previous.version === currentVersion) {
      problems.push(
        'The retained personal build must be the previous verified build, not the current one.'
      )
    }
  }
  return problems
}

/** Never offer a bad version for reinstall; only distinct, verified, older/equal targets. */
export function buildRecoveryTargets({ packages, currentVersion, compare }) {
  if (!Array.isArray(packages)) {
    return []
  }
  return packages
    .filter((pkg) => isRecord(pkg) && ['officialBaseline', 'verifiedFork'].includes(pkg.kind))
    .map((pkg) => ({
      id: pkg.kind === 'officialBaseline' ? 'official' : 'previousFork',
      kind: pkg.kind,
      version: pkg.version,
      product: pkg.product,
      displayName: expectedDisplayName(pkg.kind),
      capturedAt: pkg.capturedAt,
      sha256: pkg.sha256,
      signature: pkg.signature,
      verified: pkg.verified === true
    }))
    .filter((target) => target.verified)
    .filter((target) => {
      if (!currentVersion || !compare) {
        return true
      }
      const order = compare(target.version, currentVersion)
      return order === null ? true : order < 0
    })
    .sort((left, right) => (left.id === 'official' ? -1 : right.id === 'official' ? 1 : 0))
}

/** Confirmation token binds one target and one operation id; replay cannot apply it elsewhere. */
export function buildConfirmationToken({ targetId, operationId, acknowledgedAt }) {
  if (!targetId || !operationId || !isUtcMillis(acknowledgedAt)) {
    return null
  }
  return sha256Of(
    JSON.stringify({ targetId, operationId, acknowledgedAt, scope: 'orcab-recovery-v1' })
  )
}

export function matchesConfirmationToken({ token, targetId, operationId, acknowledgedAt }) {
  return (
    token != null && token === buildConfirmationToken({ targetId, operationId, acknowledgedAt })
  )
}
