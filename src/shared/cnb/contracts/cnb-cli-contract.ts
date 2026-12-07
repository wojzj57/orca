/**
 * Frozen serialization contract for Issue 01 (CNB command runtime), consumed by
 * 02 (CLI settings) and 03–06 (Tasks / PR / Checks / create). The owning runtime
 * MUST re-validate every value crossing the renderer / paired-client boundary with
 * the normalizers below; nothing here trusts a wire shape.
 */
import type { RuntimeClientTarget } from '../../remote-runtime/host-catalog/runtime-client-target'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId
} from '../../execution-host/execution-host'
import type { HostAuthority } from '../../execution-host/host-authority'
import type { CnbSourceProject } from '../identity/cnb-source-project'
import type { CnbRepository } from '../identity/cnb-repository'
import type { CnbError, CnbErrorCode } from '../identity/cnb-error-codes'

export const CNB_CLI_VERSION = '1.25.0' as const

/** SHA-256 of official 1.25.0 release assets and the two npm package entrypoints. */
export const CNB_CLI_ARTIFACTS = [
  {
    artifact: 'cnb-windows-x64.exe',
    platform: 'win32',
    arch: 'x64',
    kind: 'binary',
    sha256: '0cf8f2dced902461fb78d2b92aed90a78d94136cdaf597a67003a7271bc287c7'
  },
  {
    artifact: 'cnb-linux-x64',
    platform: 'linux',
    arch: 'x64',
    kind: 'binary',
    sha256: '0797f68d064b453a33cb48e6111e3bd6c4041938aac7bb6732cb10f8bb361c1b'
  },
  {
    artifact: 'cnb-linux-arm64',
    platform: 'linux',
    arch: 'arm64',
    kind: 'binary',
    sha256: '3a22d693056e8fe3205220ae3dfe07f231430bd1f2addc4a8e5680bb3872e251'
  },
  {
    artifact: 'cnb-darwin-x64',
    platform: 'darwin',
    arch: 'x64',
    kind: 'binary',
    sha256: 'b07d002ab028c810805b47a15421381fa46275476b02f2546c683054ddba320d'
  },
  {
    artifact: 'cnb-darwin-arm64',
    platform: 'darwin',
    arch: 'arm64',
    kind: 'binary',
    sha256: 'b3fd97dbf11caaa708ff5695aaa0a976008fef4b2ef72099e01975edac8e4487'
  },
  {
    artifact: 'bin/cnb.js',
    platform: 'any',
    arch: 'any',
    kind: 'npm',
    sha256: '543386855531cf622d0766f25a775fea2891e37b9bc847224909259e6c77175c'
  },
  {
    artifact: 'dist/index.js',
    platform: 'any',
    arch: 'any',
    kind: 'npm',
    sha256: '1ece129672b2ea355d19b45c59f735146e555b255ebe4446a292a4cdf26643ca'
  }
] as const

export type CnbCliArtifact = (typeof CNB_CLI_ARTIFACTS)[number]

export type CnbCliLocation =
  | { kind: 'native' }
  | { kind: 'wsl'; distro: string }
  | { kind: 'ssh'; connectionId: string }

export type CnbCliTarget = {
  runtime: RuntimeClientTarget
  location: CnbCliLocation
}

export const CNB_CLI_STATUSES = [
  'ready',
  'missing',
  'not-executable',
  'incompatible',
  'unverified',
  'unreachable',
  'runtime-too-old'
] as const
export type CnbCliStatus = (typeof CNB_CLI_STATUSES)[number]

export const CNB_CLI_CAPABILITIES = ['read-user-profile', 'read-repository-metadata'] as const
export type CnbCliCapability = (typeof CNB_CLI_CAPABILITIES)[number]

export type CnbCliProvenance = 'verified' | 'unverified' | 'unknown'

export type CnbCliStatusResult = {
  target: CnbCliTarget
  status: CnbCliStatus
  platform?: NodeJS.Platform
  arch?: string
  executablePath?: string
  version?: string
  provenance: CnbCliProvenance
  capabilities: CnbCliCapability[]
  error?: CnbError
}

/** `cnb.getCliStatus`: the client routes by `target.runtime`; the endpoint owns location. */
export type CnbGetCliStatusParams = {
  location: CnbCliLocation
  force?: boolean
}

/** Endpoint-local status data; the caller attaches the routed `target` after transport errors. */
export type CnbCliStatusPayload = Omit<CnbCliStatusResult, 'target'>

export function normalizeCnbCliLocation(value: unknown): CnbCliLocation | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const kind = 'kind' in value ? value.kind : undefined
  if (kind === 'native') {
    return { kind: 'native' }
  }
  if (kind === 'wsl') {
    const distro = 'distro' in value ? value.distro : undefined
    return typeof distro === 'string' && distro.trim()
      ? { kind: 'wsl', distro: distro.trim() }
      : null
  }
  if (kind === 'ssh') {
    const connectionId = 'connectionId' in value ? value.connectionId : undefined
    return typeof connectionId === 'string' && connectionId.trim()
      ? { kind: 'ssh', connectionId: connectionId.trim() }
      : null
  }
  return null
}

/** Login metadata reported by the official CLI in the project's execution environment. */
export type CnbRepositorySession = {
  location: CnbCliLocation
  authentication:
    | { state: 'signed-in'; user: CnbReadUserProfileResult }
    | { state: 'unavailable'; code: CnbErrorCode }
}

export type CnbLoginEvent =
  | { kind: 'started' }
  | { kind: 'authorization'; url: string }
  | { kind: 'complete'; session: CnbRepositorySession }
  | { kind: 'failed'; code: CnbErrorCode }

/** `cnb.readRepository`: validate the current CLI session against this repository. */
export type CnbReadRepositoryParams = {
  project: CnbSourceProject
}
export type CnbReadRepositoryResult = {
  repository: CnbRepository
  repositoryId: string
}

export type CnbReadUserProfileResult = { userId: string; username: string }
export type CnbReadRepositoryMetadataResult = { repository: CnbRepository; repositoryId: string }

export function normalizeCnbSourceProjectWire(value: unknown): CnbSourceProject | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const repoId = 'repoId' in value ? value.repoId : undefined
  const authority = 'authority' in value ? value.authority : undefined
  if (typeof repoId !== 'string' || !repoId.trim()) {
    return null
  }
  if (authority == null || typeof authority !== 'object' || Array.isArray(authority)) {
    return null
  }
  const endpoint = 'endpoint' in authority ? authority.endpoint : undefined
  const at = 'at' in authority ? authority.at : undefined
  if (endpoint == null || typeof endpoint !== 'object' || Array.isArray(endpoint)) {
    return null
  }
  // Validate `at` here instead of casting it: only the local host or a routable ssh: id is a
  // legitimate relative location. The owning runtime re-checks routing against its catalog.
  const parsedAt = typeof at === 'string' ? parseRoutableExecutionHostId(at) : null
  const validAt: HostAuthority['at'] | null =
    at === LOCAL_EXECUTION_HOST_ID
      ? LOCAL_EXECUTION_HOST_ID
      : parsedAt?.kind === 'ssh'
        ? parsedAt.id
        : null
  if (!validAt) {
    return null
  }
  const ek = 'kind' in endpoint ? endpoint.kind : undefined
  if (ek === 'self') {
    return { repoId, authority: { endpoint: { kind: 'self' }, at: validAt } }
  }
  if (ek === 'environment') {
    const environmentId = 'environmentId' in endpoint ? endpoint.environmentId : undefined
    return typeof environmentId === 'string' && environmentId.trim()
      ? {
          repoId,
          authority: {
            endpoint: { kind: 'environment', environmentId: environmentId.trim() },
            at: validAt
          }
        }
      : null
  }
  return null
}
