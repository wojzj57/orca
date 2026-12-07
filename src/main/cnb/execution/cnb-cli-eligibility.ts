import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { fileStatSignature } from '../../filesystem/file-stat-signature'
import {
  CNB_CLI_ARTIFACTS,
  CNB_CLI_VERSION,
  type CnbCliArtifact,
  type CnbCliCapability,
  type CnbCliStatusPayload
} from '../../../shared/cnb/contracts/cnb-cli-contract'
import type { CnbErrorCode } from '../../../shared/cnb/identity/cnb-error-codes'
import { readWslCnbFileIdentity, type CnbWslExecutionLocation } from './cnb-wsl-discovery'

/** File identity resolved inside the owning runtime; the renderer can never supply a path. */
export type CnbCliFileIdentity = {
  executablePath: string
  signature: string
  sha256: string
  artifact: CnbCliArtifact
  location?: CnbWslExecutionLocation
}

/** A candidate passed by the runtime's own discovery, never from a wire value. */
export type CnbCliCandidate = {
  executablePath: string
  /** Optional npm entrypoint that must also match a locked npm artifact. */
  entrypointPath?: string
  location?: CnbWslExecutionLocation
  guestArch?: 'x64' | 'arm64'
}

export type CnbCliEligibility =
  | { ok: true; identity: CnbCliFileIdentity }
  | { ok: false; code: CnbErrorCode; context?: { httpStatus?: number } }

function artifactFor(platform: NodeJS.Platform, arch: string): CnbCliArtifact | undefined {
  return CNB_CLI_ARTIFACTS.find(
    (a) => a.kind === 'binary' && a.platform === platform && a.arch === arch
  )
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

/**
 * Confirm the full resolved path, file identity, and locked SHA-256 BEFORE any token is
 * injected into a child. A same-named candidate whose digest does not match a locked
 * artifact is rejected. Returns the identity so a second check can detect file replacement.
 */
export async function verifyCnbCliCandidate(
  candidate: CnbCliCandidate,
  platform: NodeJS.Platform,
  arch: string
): Promise<CnbCliEligibility> {
  if (candidate.location) {
    const artifact = artifactFor('linux', candidate.guestArch ?? '')
    if (!artifact) {
      return { ok: false, code: 'cnb_cli_incompatible' }
    }
    const guest = await readWslCnbFileIdentity(
      candidate.location.distro,
      candidate.executablePath,
      candidate.location.expectedUid
    )
    if (!guest) {
      return { ok: false, code: 'cnb_cli_unreachable' }
    }
    if (guest.sha256 !== artifact.sha256) {
      return { ok: false, code: 'cnb_cli_hash_mismatch' }
    }
    return {
      ok: true,
      identity: {
        executablePath: candidate.executablePath,
        signature: guest.signature,
        sha256: guest.sha256,
        artifact,
        location: candidate.location
      }
    }
  }
  const artifact = artifactFor(platform, arch)
  if (!artifact) {
    return { ok: false, code: 'cnb_cli_incompatible' }
  }
  try {
    const metadata = await stat(candidate.executablePath, { bigint: true })
    if (!metadata.isFile()) {
      return { ok: false, code: 'cnb_cli_not_executable' }
    }
    const digest = await sha256File(candidate.executablePath)
    if (digest !== artifact.sha256) {
      return { ok: false, code: 'cnb_cli_hash_mismatch' }
    }
    if (candidate.entrypointPath) {
      const entryArtifact = CNB_CLI_ARTIFACTS.find(
        (a) => a.kind === 'npm' && a.artifact === 'dist/index.js'
      )
      if (!entryArtifact || (await sha256File(candidate.entrypointPath)) !== entryArtifact.sha256) {
        return { ok: false, code: 'cnb_cli_hash_mismatch' }
      }
    }
    const signature = `${fileStatSignature(metadata)}:${digest}`
    return {
      ok: true,
      identity: { executablePath: candidate.executablePath, signature, sha256: digest, artifact }
    }
  } catch {
    return { ok: false, code: 'cnb_cli_missing' }
  }
}

/** Re-verify a path immediately before token injection; detects replacement since discovery. */
export async function reverifyCnbCliIdentity(identity: CnbCliFileIdentity): Promise<boolean> {
  if (identity.location) {
    const guest = await readWslCnbFileIdentity(
      identity.location.distro,
      identity.executablePath,
      identity.location.expectedUid
    )
    return guest?.sha256 === identity.sha256 && guest.signature === identity.signature
  }
  try {
    const metadata = await stat(identity.executablePath, { bigint: true })
    const digest = await sha256File(identity.executablePath)
    return digest === identity.sha256 && identity.signature.startsWith(fileStatSignature(metadata))
  } catch {
    return false
  }
}

export function cnbCliStatusFromEligibility(
  eligibility: CnbCliEligibility,
  platform: NodeJS.Platform,
  arch: string,
  capabilities: CnbCliCapability[]
): CnbCliStatusPayload {
  const base = {
    platform,
    arch,
    provenance: eligibility.ok ? ('verified' as const) : ('unknown' as const)
  }
  if (!eligibility.ok) {
    const status = cnbStatusForErrorCode(eligibility.code)
    return { ...base, status, capabilities: [], error: { code: eligibility.code } }
  }
  return {
    ...base,
    status: 'ready',
    executablePath: eligibility.identity.executablePath,
    version: CNB_CLI_VERSION,
    capabilities
  }
}

const CLI_STATUS_BY_ERROR_CODE: Partial<Record<CnbErrorCode, CnbCliStatusPayload['status']>> = {
  cnb_cli_missing: 'missing',
  cnb_cli_not_executable: 'not-executable',
  cnb_cli_incompatible: 'incompatible',
  cnb_cli_hash_mismatch: 'unverified',
  cnb_cli_unverified: 'unverified',
  cnb_cli_unreachable: 'unreachable',
  cnb_cli_runtime_too_old: 'runtime-too-old'
}

function cnbStatusForErrorCode(code: CnbErrorCode): CnbCliStatusPayload['status'] {
  return CLI_STATUS_BY_ERROR_CODE[code] ?? 'unverified'
}
