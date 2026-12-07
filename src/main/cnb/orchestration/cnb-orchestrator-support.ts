import type { Repo } from '../../../shared/repository/repo-types'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import {
  getRepoExecutionHostId,
  getRepoSshConnectionId,
  isRepoOnCatalogHost,
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toSshExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { getRepoHostIdentity } from '../../../shared/repository/repo-host-identity'
import type { HostAuthority } from '../../../shared/execution-host/host-authority'
import { resolveCnbPlatformLocationForRepo } from './cnb-platform-location'
import { readCurrentCnbRepository } from './cnb-current-repository'
import { parseCnbRepository, type CnbRepository } from '../../../shared/cnb/identity/cnb-repository'
import type { CnbSourceProject } from '../../../shared/cnb/identity/cnb-source-project'
import type { CnbErrorCode } from '../../../shared/cnb/identity/cnb-error-codes'
import type { CnbCliLocation } from '../../../shared/cnb/contracts/cnb-cli-contract'
import {
  verifyCnbCliCandidate,
  type CnbCliCandidate,
  type CnbCliEligibility,
  type CnbCliFileIdentity
} from '../execution/cnb-cli-eligibility'
import type { CnbCommandRequest, CnbCommandOutcome } from '../execution/cnb-command-runtime'

type CnbErrorDetails = {
  httpStatus?: number
  repository?: string
  resultUnconfirmed?: boolean
  guestStopUnverified?: boolean
}

export class CnbOrchestratorError extends Error {
  constructor(
    public readonly code: CnbErrorCode,
    public readonly context?: CnbErrorDetails
  ) {
    super(code)
    this.name = 'CnbOrchestratorError'
  }

  /** Non-secret context only; the RPC error mapper forwards this as `error.data`. */
  get data(): CnbErrorDetails | undefined {
    return this.context
  }
}

export type CnbOrchestratorDeps = {
  store: RuntimeStore
  resolveCliCandidate: (location: CnbCliLocation) => Promise<CnbCliCandidate | null>
  resolveCliEligibility?: (location: CnbCliLocation) => Promise<CnbCliEligibility>
  /** Authenticated transport: paired callers name this endpoint, local callers use `self`. */
  endpointIsEnvironment: () => boolean
  verifyCandidate?: (
    candidate: CnbCliCandidate,
    platform: NodeJS.Platform,
    arch: string
  ) => Promise<CnbCliEligibility>
  runCommand?: <T = unknown>(request: CnbCommandRequest) => Promise<CnbCommandOutcome<T>>
  readCurrentRepository?: (
    repo: Repo,
    location: CnbCliLocation,
    signal?: AbortSignal
  ) => Promise<CnbRepository | null>
}

export type CnbResolvedProject = {
  repo: Repo
  repository: CnbRepository
  location: CnbCliLocation
  identityKey: string
  sourcePath: string
}

export function outcomeToError<T>(outcome: CnbCommandOutcome<T>): T {
  if (outcome.ok) {
    return outcome.value
  }
  throw new CnbOrchestratorError(outcome.code, {
    httpStatus: outcome.httpStatus,
    resultUnconfirmed: outcome.resultUnconfirmed,
    guestStopUnverified: outcome.guestStopUnverified
  })
}

export function cnbAuthorityAtForRepo(repo: Repo): HostAuthority['at'] {
  const parsedHost = parseExecutionHostId(getRepoExecutionHostId(repo))
  if (parsedHost?.kind === 'ssh') {
    return parsedHost.id
  }
  const sshConnectionId = getRepoSshConnectionId(repo)
  return parsedHost?.kind === 'runtime' && sshConnectionId
    ? toSshExecutionHostId(sshConnectionId)
    : LOCAL_EXECUTION_HOST_ID
}

/** Select only the registration owned by this authenticated caller and host. */
export function resolveProjectRow(deps: CnbOrchestratorDeps, project: CnbSourceProject): Repo {
  const { store } = deps
  const endpointKind = project.authority.endpoint.kind
  if (endpointKind !== (deps.endpointIsEnvironment() ? 'environment' : 'self')) {
    throw new CnbOrchestratorError('cnb_target_unavailable')
  }
  const matching = store.getRepos().filter((candidate) => {
    if (candidate.id !== project.repoId) {
      return false
    }
    return cnbAuthorityAtForRepo(candidate) === project.authority.at
  })
  const repo = matching.length === 1 ? matching[0] : undefined
  if (!repo) {
    throw new CnbOrchestratorError(
      matching.length > 1 ? 'cnb_target_unavailable' : 'cnb_project_not_found'
    )
  }
  return repo
}

/** Resolve the owning runtime's repo row, submitted authority, and current CNB repository identity. */
export function resolveProject(
  deps: CnbOrchestratorDeps,
  project: CnbSourceProject
): { repo: Repo; repository: ReturnType<typeof parseCnbRepository>; location: CnbCliLocation } {
  const { store } = deps
  const repo = resolveProjectRow(deps, project)
  const runtime = isRepoOnCatalogHost(repo)
    ? resolveCnbPlatformLocationForRepo(store, repo)
    : { location: { kind: 'native' as const } }
  if ('error' in runtime) {
    throw new CnbOrchestratorError(runtime.error)
  }
  const remoteUrl = repo.gitRemoteIdentity?.remoteUrl ?? ''
  return { repo, repository: parseCnbRepository(remoteUrl), location: runtime.location }
}

/** Read the repository's live Git remote at the file host, including an existing SSH connection. */
export async function readCnbRepositoryForRepo(
  deps: CnbOrchestratorDeps,
  repo: Repo,
  location: CnbCliLocation,
  signal?: AbortSignal,
  force = true
): Promise<CnbRepository | null> {
  if (signal?.aborted) {
    throw new CnbOrchestratorError('cnb_cancelled')
  }
  const repository = deps.readCurrentRepository
    ? await deps.readCurrentRepository(repo, location, signal)
    : await readCurrentCnbRepository(deps.store, repo, signal, { background: !force })
  if (signal?.aborted) {
    throw new CnbOrchestratorError('cnb_cancelled')
  }
  if (repository === 'unavailable') {
    throw new CnbOrchestratorError('cnb_target_unavailable')
  }
  return repository
}

export async function resolveProjectForSession(
  deps: CnbOrchestratorDeps,
  project: CnbSourceProject,
  signal?: AbortSignal,
  force = true
): Promise<CnbResolvedProject | null> {
  const { repo, location } = resolveProject(deps, project)
  const repository = await readCnbRepositoryForRepo(deps, repo, location, signal, force)
  if (!repository) {
    return null
  }
  return {
    repo,
    repository,
    location,
    identityKey: getRepoHostIdentity(repo),
    sourcePath: repo.path
  }
}

export async function resolveProjectForCommand(
  deps: CnbOrchestratorDeps,
  project: CnbSourceProject,
  signal?: AbortSignal
): Promise<CnbResolvedProject> {
  const snapshot = await resolveProjectForSession(deps, project, signal)
  if (!snapshot) {
    throw new CnbOrchestratorError('cnb_invalid_repository')
  }
  return snapshot
}

export async function revalidateProject(
  deps: CnbOrchestratorDeps,
  project: CnbSourceProject,
  snapshot: CnbResolvedProject,
  signal?: AbortSignal,
  force = true
): Promise<void> {
  let current: ReturnType<typeof resolveProject>
  try {
    current = resolveProject(deps, project)
  } catch {
    throw new CnbOrchestratorError('cnb_project_changed')
  }
  if (
    getRepoHostIdentity(current.repo) !== snapshot.identityKey ||
    current.repo.path !== snapshot.sourcePath ||
    locationKey(current.location) !== locationKey(snapshot.location)
  ) {
    throw new CnbOrchestratorError('cnb_project_changed')
  }
  const repository = await readCnbRepositoryForRepo(
    deps,
    current.repo,
    current.location,
    signal,
    force
  )
  if (!repository || repository.path !== snapshot.repository.path) {
    throw new CnbOrchestratorError('cnb_project_changed')
  }
}

/** SSH project commands run on the owning desktop; only native and WSL are executable here. */
export function assertCnbExecutableLocation(location: CnbCliLocation): void {
  if (location.kind === 'ssh') {
    throw new CnbOrchestratorError('cnb_cli_unreachable')
  }
}

/** Resolve and verify the CLI file identity before execution. */
export async function verifiedIdentity(
  deps: CnbOrchestratorDeps,
  location: CnbCliLocation
): Promise<CnbCliFileIdentity> {
  assertCnbExecutableLocation(location)
  let eligibility: CnbCliEligibility
  if (deps.resolveCliEligibility) {
    eligibility = await deps.resolveCliEligibility(location)
  } else {
    const candidate = await deps.resolveCliCandidate(location)
    if (!candidate) {
      throw new CnbOrchestratorError('cnb_cli_missing')
    }
    const verify: (
      c: CnbCliCandidate,
      p: NodeJS.Platform,
      a: string
    ) => Promise<CnbCliEligibility> = deps.verifyCandidate ?? verifyCnbCliCandidate
    eligibility = await verify(candidate, process.platform, process.arch)
  }
  if (!eligibility.ok) {
    throw new CnbOrchestratorError(eligibility.code)
  }
  return eligibility.identity
}

export function locationKey(location: CnbCliLocation): string {
  if (location.kind === 'native') {
    return 'native'
  }
  return location.kind === 'wsl' ? `wsl:${location.distro}` : `ssh:${location.connectionId}`
}
