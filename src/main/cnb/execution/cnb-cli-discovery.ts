import { stat } from 'node:fs/promises'
import { homedir, platform, arch } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import {
  CNB_CLI_ARTIFACTS,
  CNB_CLI_VERSION,
  type CnbCliArtifact,
  type CnbCliLocation,
  type CnbCliStatusPayload
} from '../../../shared/cnb/contracts/cnb-cli-contract'
import { listLocalCommandPaths } from '../../ipc/command-path/command-path-resolver'
import {
  cnbCliStatusFromEligibility,
  verifyCnbCliCandidate,
  type CnbCliCandidate,
  type CnbCliEligibility
} from './cnb-cli-eligibility'
import { discoverWslCnbCandidates, type CnbWslExecutionLocation } from './cnb-wsl-discovery'

const CNB_COMMAND = 'cnb'

function binaryArtifact(
  targetPlatform: NodeJS.Platform = platform(),
  targetArch: string = arch()
): CnbCliArtifact | undefined {
  return CNB_CLI_ARTIFACTS.find(
    (a) => a.kind === 'binary' && a.platform === targetPlatform && a.arch === targetArch
  )
}

/**
 * Pure candidate filter (no fs): a candidate must be absolute and outside the current cwd
 * and any worktree checkout. Narrow exclusions keep a checked-out repo from being mistaken
 * for a system install; everything else on PATH (Program Files, /usr/local/bin, %LOCALAPPDATA%)
 * stays discoverable. `cwd` is injected so this is deterministically testable.
 */
export function selectCnbCliCandidatePaths(paths: readonly string[], cwd: string): string[] {
  const root = resolve(cwd)
  const seen = new Set<string>()
  const result: string[] = []
  for (const candidate of paths) {
    if (!isAbsolute(candidate)) {
      continue
    }
    const normalized = resolve(candidate)
    const sep = process.platform === 'win32' ? '\\' : '/'
    const inCwd =
      normalized === root ||
      normalized.startsWith(`${root}${sep}`) ||
      normalized.startsWith(`${root}/`) ||
      normalized.startsWith(`${root}\\`)
    if (inCwd || normalized.includes(`${sep}worktrees${sep}`)) {
      continue
    }
    const key = normalized.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(candidate)
  }
  return result
}

async function existingFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** Absolute-path candidates owned by this runtime; a verified user install is preferred. */
export async function cnbCliInstallCandidates(
  targetPlatform: NodeJS.Platform = platform(),
  targetArch: string = arch()
): Promise<string[]> {
  const artifact = binaryArtifact(targetPlatform, targetArch)
  if (!artifact) {
    return []
  }
  const userInstall = join(homedir(), '.orca', 'cnb', CNB_CLI_VERSION, artifact.artifact)
  // PATH lookup is filesystem-only (async stat/access) and yields absolute paths.
  const onPath = await listLocalCommandPaths(CNB_COMMAND)
  // The fixed install location can be inside the daemon cwd when an isolated HOME lives there.
  const allowed = new Set([userInstall, ...selectCnbCliCandidatePaths(onPath, process.cwd())])
  const candidates: string[] = []
  for (const candidate of allowed) {
    if (await existingFile(candidate)) {
      candidates.push(candidate)
    }
  }
  return candidates
}

/**
 * Find the first candidate whose full path and artifact digest verify. A damaged same-named
 * program earlier on PATH must not keep a later official install from receiving credentials.
 */
export async function resolveCnbCliCandidate(
  location: CnbCliLocation
): Promise<CnbCliCandidate | null> {
  if (location.kind === 'wsl') {
    const discovery = await discoverWslCnbCandidates(location.distro)
    if (discovery.status !== 'ready') {
      return null
    }
    for (const executablePath of discovery.paths) {
      const candidate: CnbCliCandidate = {
        executablePath,
        location,
        guestArch: discovery.arch
      }
      if ((await verifyCnbCliCandidate(candidate, 'linux', discovery.arch)).ok) {
        return candidate
      }
    }
    return null
  }
  if (location.kind === 'ssh') {
    return null
  }
  for (const executablePath of await cnbCliInstallCandidates()) {
    const eligibility = await verifyCnbCliCandidate({ executablePath }, platform(), arch())
    if (eligibility.ok) {
      return { executablePath }
    }
  }
  return null
}

async function nativeCliEligibility(location: CnbCliLocation): Promise<CnbCliEligibility> {
  if (location.kind !== 'native') {
    return { ok: false, code: 'cnb_cli_unreachable' }
  }
  const candidates = await cnbCliInstallCandidates()
  if (candidates.length === 0) {
    return { ok: false, code: 'cnb_cli_missing' }
  }
  let eligibility: CnbCliEligibility = { ok: false, code: 'cnb_cli_missing' }
  for (const executablePath of candidates) {
    eligibility = await verifyCnbCliCandidate({ executablePath }, platform(), arch())
    if (eligibility.ok) {
      break
    }
  }
  return eligibility
}

async function wslCliEligibility(location: CnbWslExecutionLocation): Promise<{
  eligibility: CnbCliEligibility
  arch?: 'x64' | 'arm64'
}> {
  const discovery = await discoverWslCnbCandidates(location.distro, location.expectedUid)
  if (discovery.status === 'identity-changed') {
    return { eligibility: { ok: false, code: 'cnb_scope_identity_changed' } }
  }
  if (discovery.status === 'unreachable') {
    return { eligibility: { ok: false, code: 'cnb_cli_unreachable' } }
  }
  if (discovery.status === 'incompatible') {
    return { eligibility: { ok: false, code: 'cnb_cli_incompatible' } }
  }
  if (discovery.status === 'missing') {
    return { eligibility: { ok: false, code: 'cnb_cli_missing' }, arch: discovery.arch }
  }
  if (discovery.status !== 'ready') {
    return { eligibility: { ok: false, code: 'cnb_cli_unreachable' } }
  }
  let eligibility: CnbCliEligibility = { ok: false, code: 'cnb_cli_missing' }
  for (const executablePath of discovery.paths) {
    eligibility = await verifyCnbCliCandidate(
      { executablePath, location, guestArch: discovery.arch },
      'linux',
      discovery.arch
    )
    if (eligibility.ok) {
      break
    }
  }
  return { eligibility, arch: discovery.arch }
}

/** Resolve a verified identity or preserve the exact reason discovery failed. */
export async function resolveCnbCliEligibility(
  location: Exclude<CnbCliLocation, { kind: 'wsl' }> | CnbWslExecutionLocation
): Promise<CnbCliEligibility> {
  if (location.kind === 'wsl') {
    return (await wslCliEligibility(location)).eligibility
  }
  return location.kind === 'native'
    ? nativeCliEligibility(location)
    : { ok: false, code: 'cnb_cli_unreachable' }
}

/** `force` is cache invalidation only; file verification always runs for this endpoint-local probe. */
export async function getCnbCliStatus(params: {
  location: CnbCliLocation
  force?: boolean
}): Promise<CnbCliStatusPayload> {
  void params.force
  if (params.location.kind === 'wsl') {
    const { eligibility, arch } = await wslCliEligibility(params.location)
    return cnbCliStatusFromEligibility(eligibility, 'linux', arch ?? '', [
      'read-user-profile',
      'read-repository-metadata'
    ])
  }
  const eligibility = await nativeCliEligibility(params.location)
  return cnbCliStatusFromEligibility(eligibility, platform(), arch(), [
    'read-user-profile',
    'read-repository-metadata'
  ])
}
