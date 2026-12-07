/**
 * A CNB account scope names an execution location without requiring an open project. The owning
 * runtime resolves the location and its effective OS user; wire values are never trusted as paths.
 */
import type { RuntimeClientTarget } from '../../remote-runtime/host-catalog/runtime-client-target'
import type { CnbCliLocation } from './cnb-cli-contract'
import type { CnbErrorCode } from '../identity/cnb-error-codes'

export const CNB_HOST = 'cnb.cool' as const

/** A location the client may select. Only registered host/distribution identifiers are accepted. */
export type CnbAccountLocation =
  | { kind: 'native' }
  | { kind: 'wsl'; distro: string }
  /** An authenticated paired runtime resolves both locations on its own host. */
  | { kind: 'environment'; environmentId: string }
  | { kind: 'environment-wsl'; environmentId: string; distro: string }

export type CnbAccountScope = {
  target: RuntimeClientTarget
  location: CnbAccountLocation
}

/** Effective OS identity resolved inside the target runtime, never supplied by the client. */
export type CnbAccountIdentity = {
  uid: string
  username: string
  /** Distinguishes native macOS/Linux/Windows and WSL distributions. */
  platform: NodeJS.Platform
  location: CnbCliLocation
}

export type CnbScopeStatusState =
  | 'checking'
  | 'signed-in'
  | 'signed-out'
  | 'cli-missing'
  | 'cli-unavailable'
  | 'cli-incompatible'
  | 'query-failed'
  | 'unsupported'

export type CnbScopeStatus = {
  scope: CnbAccountScope
  identity: CnbAccountIdentity | null
  state: CnbScopeStatusState
  /** Non-secret username when signed in. */
  username?: string
  version?: string
  executablePath?: string
  error?: CnbErrorCode
}

export type CnbGetScopeStatusParams = { location: CnbAccountLocation; force?: boolean }
export type CnbScopeLoginEvent =
  | { kind: 'started' }
  | { kind: 'authorization'; url: string }
  | { kind: 'complete'; status: CnbScopeStatus }
  | { kind: 'failed'; code: CnbErrorCode }

/** Stable scope key including the resolved UID; cache, de-dup and stale-result checks all use it. */
export type CnbScopeKey = string

export function cnbAccountScopeKey(
  scope: CnbAccountScope,
  identity: CnbAccountIdentity | null
): CnbScopeKey {
  const location = scope.location
  const place =
    location.kind === 'native'
      ? 'native'
      : location.kind === 'wsl'
        ? `wsl:${location.distro}`
        : location.kind === 'environment-wsl'
          ? `env-wsl:${location.environmentId}:${location.distro}`
          : `env:${location.environmentId}`
  return `${scope.target.kind === 'environment' ? scope.target.environmentId : 'self'}|${place}|${identity?.uid ?? 'unknown'}`
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Strict wire normalizer: no executable paths, URLs or user names cross this boundary. */
export function normalizeCnbAccountLocation(value: unknown): CnbAccountLocation | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const kind = 'kind' in value ? value.kind : undefined
  if (kind === 'native') {
    return { kind: 'native' }
  }
  if (kind === 'wsl') {
    const distro = nonEmptyString('distro' in value ? value.distro : undefined)
    return distro ? { kind: 'wsl', distro } : null
  }
  if (kind === 'environment') {
    const environmentId = nonEmptyString('environmentId' in value ? value.environmentId : undefined)
    return environmentId ? { kind: 'environment', environmentId } : null
  }
  if (kind === 'environment-wsl') {
    const environmentId = nonEmptyString('environmentId' in value ? value.environmentId : undefined)
    const distro = nonEmptyString('distro' in value ? value.distro : undefined)
    return environmentId && distro ? { kind: 'environment-wsl', environmentId, distro } : null
  }
  return null
}

export function cnbAccountEnvironmentId(location: CnbAccountLocation): string | null {
  return location.kind === 'environment' || location.kind === 'environment-wsl'
    ? location.environmentId
    : null
}

export function cnbAccountScopeForTarget(
  target: RuntimeClientTarget,
  location: CnbAccountLocation
): CnbAccountScope | null {
  if (target.kind === 'environment') {
    // A paired runtime resolves its own native/WSL location; the client only names the runtime.
    return cnbAccountEnvironmentId(location) === target.environmentId ? { target, location } : null
  }
  return location.kind === 'native' || location.kind === 'wsl' ? { target, location } : null
}
