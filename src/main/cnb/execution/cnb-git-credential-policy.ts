import { stat } from 'node:fs/promises'
import { fileStatSignature } from '../../filesystem/file-stat-signature'
import { resolveCnbCliEligibility } from './cnb-cli-discovery'
import type { CnbCliFileIdentity } from './cnb-cli-eligibility'
import { readWslIdentity } from './cnb-wsl-identity-read'
import type { CnbGitCredentialShell } from '../../../shared/cnb/git/cnb-git-credential-config'
import {
  withCnbGitCredentialEnv,
  hasCnbGitCredentialEnv
} from '../../../shared/cnb/git/cnb-git-credential-config'

/** Resolved per ACTUAL execution host; a Windows path never crosses into a WSL guest. */
export type CnbCredentialPolicy = {
  executablePath: string
  shell: CnbGitCredentialShell
  location: 'native' | 'wsl'
  identity: CnbCliFileIdentity
}

export type CnbCredentialPolicyOptions = {
  platform: NodeJS.Platform
  wslDistro?: string
  wslUid?: string
  /** SSH-only checkout/PTY keeps that host's existing Git auth. */
  sshHost?: boolean
}

const POLICY_TTL_MS = 30_000
const cache = new Map<string, { policy: CnbCredentialPolicy | null; expiresAt: number }>()
const resolving = new Map<string, Promise<CnbCredentialPolicy | null>>()

/**
 * Cheap cache-hit guard: detect path replacement without re-hashing the whole binary on every
 * local `status`. A full digest is verified once at resolution; here only file metadata decides
 * whether the trusted identity still describes the same bytes. WSL identities were verified in
 * the guest and cannot be stat-checked from Windows, so their short TTL is the guard.
 */
async function nativeIdentityStillPresent(policy: CnbCredentialPolicy): Promise<boolean> {
  if (policy.identity.location) {
    return true
  }
  try {
    const metadata = await stat(policy.executablePath, { bigint: true })
    return metadata.isFile() && policy.identity.signature.startsWith(fileStatSignature(metadata))
  } catch {
    return false
  }
}

function cacheKey(options: CnbCredentialPolicyOptions): string {
  return JSON.stringify([options.platform, options.wslDistro, options.wslUid])
}

function shellFor(platform: NodeJS.Platform, location: 'native' | 'wsl'): CnbGitCredentialShell {
  // WSL guest Git always POSIX; Git for Windows runs credential helpers through cmd.exe.
  return location === 'wsl' || platform !== 'win32' ? 'posix' : 'cmd'
}

/**
 * Resolve a verified helper for the host that will actually run Git. SSH-only hosts keep their
 * own Git auth; a missing/unverified CLI returns null so unrelated Git and terminals stay intact.
 * Paths come only from this runtime's verified artifact identity, never a caller or wire value.
 */
export async function resolveCnbGitCredentialPolicy(
  options: CnbCredentialPolicyOptions
): Promise<CnbCredentialPolicy | null> {
  if (options.sshHost) {
    return null
  }
  if (options.wslDistro && options.wslUid === undefined) {
    const execution = await readWslIdentity(options.wslDistro).catch(() => null)
    if (!execution) {
      return null
    }
    options = { ...options, wslUid: execution.location.expectedUid }
  }
  const key = cacheKey(options)
  const cached = cache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    if (!cached.policy || (await nativeIdentityStillPresent(cached.policy))) {
      return cached.policy
    }
    if (cache.get(key) === cached) {
      cache.delete(key)
    }
  }
  const pending = resolving.get(key)
  if (pending) {
    return pending
  }
  const resolution = resolveUncached(options)
  resolving.set(key, resolution)
  try {
    const policy = await resolution
    cache.set(key, { policy, expiresAt: Date.now() + POLICY_TTL_MS })
    return policy
  } finally {
    resolving.delete(key)
  }
}

async function resolveUncached(
  options: CnbCredentialPolicyOptions
): Promise<CnbCredentialPolicy | null> {
  try {
    if (options.wslDistro) {
      const eligibility = await resolveCnbCliEligibility({
        kind: 'wsl',
        distro: options.wslDistro,
        expectedUid: options.wslUid
      })
      if (!eligibility.ok) {
        return null
      }
      return {
        executablePath: eligibility.identity.executablePath,
        shell: shellFor(options.platform, 'wsl'),
        location: 'wsl',
        identity: eligibility.identity
      }
    }
    const eligibility = await resolveCnbCliEligibility({ kind: 'native' })
    if (!eligibility.ok) {
      return null
    }
    return {
      executablePath: eligibility.identity.executablePath,
      shell: shellFor(options.platform, 'native'),
      location: 'native',
      identity: eligibility.identity
    }
  } catch {
    return null
  }
}

/**
 * Synchronous cache peek for spawn paths that cannot await discovery. Never triggers I/O:
 * a cold cache simply yields null (no injection), so synchronous spawns never block.
 */
export function peekCnbGitCredentialPolicy(
  options: CnbCredentialPolicyOptions
): CnbCredentialPolicy | null {
  if (options.sshHost || (options.wslDistro && options.wslUid === undefined)) {
    return null
  }
  const cached = cache.get(cacheKey(options))
  return cached && cached.expiresAt > Date.now() ? cached.policy : null
}

/** Merge the resolved helper config into a subprocess env, non-fatal when policy is null. */
export function applyCnbGitCredentialEnv(
  env: NodeJS.ProcessEnv,
  policy: CnbCredentialPolicy | null,
  platform: NodeJS.Platform
): NodeJS.ProcessEnv {
  if (!policy) {
    return env
  }
  return withCnbGitCredentialEnv(env, {
    cliPath: policy.executablePath,
    shell: policy.shell,
    platform,
    target: policy.location
  })
}

/** Final env additions (or null when unavailable), including WSLENV forwarding on Windows. */
export async function cnbGitCredentialEnvForHost(
  options: CnbCredentialPolicyOptions
): Promise<NodeJS.ProcessEnv | null> {
  const policy = await resolveCnbGitCredentialPolicy(options)
  if (!policy) {
    return null
  }
  return applyCnbGitCredentialEnv({}, policy, options.platform)
}

/**
 * Resolve the host policy once and merge it into the given env. The current process is always
 * the execution host; `wslDistro` selects the guest when Git will run there. Non-fatal by
 * design: a missing CLI, an unreachable distro, or a quoting failure leaves env untouched.
 */
export async function injectCnbGitCredentialEnv(
  env: NodeJS.ProcessEnv,
  wslDistro?: string
): Promise<NodeJS.ProcessEnv> {
  // Idempotent: an upstream caller may have already injected the same chain (e.g. clone ->
  // gitSpawnAfterWindowsEnvironmentReady). Appending twice would duplicate the helper chain.
  if (hasCnbGitCredentialEnv(env)) {
    return env
  }
  const options: CnbCredentialPolicyOptions = {
    platform: process.platform,
    ...(wslDistro ? { wslDistro } : {})
  }
  try {
    return applyCnbGitCredentialEnv(
      env,
      await resolveCnbGitCredentialPolicy(options),
      options.platform
    )
  } catch {
    return env
  }
}
