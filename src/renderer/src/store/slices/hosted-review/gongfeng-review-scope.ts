import { parseHostAuthorityKey } from '../../../../../shared/execution-host/host-authority'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { getRuntimeEnvironmentRegistration } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { isRuntimeHostKnownUnreachable } from '@/runtime/hosts/connections/runtime-host-connection-state'
import type { RuntimeStatuses } from '../runtime-status/views/runtime-status-owner'
import { normalizeGitRemoteUrl } from '../../../../../shared/git/remotes/git-remote-identity'
import {
  isGongfengProjectPath,
  parseGongfengRemote
} from '../../../../../shared/gongfeng/gongfeng-remote'
import {
  gongfengReviewLink,
  matchesGongfengReviewLink,
  type StoredGongfengReview
} from '../../../../../shared/gongfeng/gongfeng-review-binding'
import type { HostedReviewInfo } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import {
  findHostedReviewRepoForFetch,
  type HostedReviewFetchOptions
} from './hosted-review-cache-state'

const registrationIds = new WeakMap<object, number>()
let nextId = 0

export function gongfengReviewEnvironmentId(repo: Repo | null | undefined) {
  const host = repo && parseHostAuthorityKey(getRepoExecutionHostId(repo))?.endpoint
  return host?.kind === 'environment' ? host.environmentId : null
}

/** Undefined is local. Null withdraws paired-host data until a new read can be admitted. */
export function gongfengReviewScope(
  pairing: PublicKnownRuntimeEnvironment | undefined,
  statuses: RuntimeStatuses
): string | null {
  if (!pairing) {
    return null
  }
  const environmentId = pairing.id
  const status = statuses.get(environmentId)
  const snapshot = status?.snapshot
  if (
    snapshot?.retired ||
    snapshot?.verification === 'blocked' ||
    snapshot?.transport === 'disconnected' ||
    isRuntimeHostKnownUnreachable(snapshot) ||
    (status?.status === null && !snapshot)
  ) {
    return null
  }
  const registration = getRuntimeEnvironmentRegistration(environmentId)
  if (!registration) {
    return null
  }
  let id = registrationIds.get(registration)
  if (id === undefined) {
    id = ++nextId
    registrationIds.set(registration, id)
  }
  return JSON.stringify([
    environmentId,
    id,
    registration.revision,
    status?.connectionGeneration ?? 0,
    status?.hostContactEpoch ?? 0,
    status?.status?.runtimeId ?? pairing.runtimeId
  ])
}

/** Undefined means the catalog does not identify origin; null means a known non-Gongfeng origin. */
export function catalogGongfengProject(repo: Repo | null | undefined): string | null | undefined {
  const remote = repo?.gitRemoteIdentity
  if (!remote) {
    return remote
  }
  if (remote.remoteName === 'origin') {
    return parseGongfengRemote(remote.remoteUrl)
  }
  const origin = remote.originCanonicalKey
  if (!origin) {
    return origin
  }
  const prefix = 'git.woa.com/'
  const project = origin.slice(prefix.length)
  return origin.startsWith(prefix) && isGongfengProjectPath(project) ? project : null
}

export function matchesGongfengRead(
  repo: Repo | null | undefined,
  hint: StoredGongfengReview | null | undefined,
  review: HostedReviewInfo
): boolean {
  if (
    hint != null &&
    (review.provider !== 'gongfeng' || !matchesGongfengReviewLink(hint, review))
  ) {
    return false
  }
  const project = catalogGongfengProject(repo)
  if (review.provider !== 'gongfeng') {
    return !project
  }
  if (project === undefined) {
    return true
  }
  const target = review.gongfeng && gongfengReviewLink(review.url, review.gongfeng)
  return !!target && target.projectPath === project && target.iid === review.number
}

export function needsGongfengReviewRead(
  entry:
    | {
        data: HostedReviewInfo | null
        gongfengReadScope?: string
        gongfengCheckoutHead?: string | null
        gongfengError?: string
      }
    | undefined,
  repo: Repo | undefined,
  scope: string | null | undefined,
  head: string | null | undefined,
  hint: StoredGongfengReview | null | undefined
): boolean {
  const current = currentGongfengReviewEntry(entry, scope, head)
  if (!current || current.gongfengError || (head && head !== current.gongfengCheckoutHead)) {
    return true
  }
  return (
    current.data !== null &&
    (current.data.provider !== 'gongfeng' ||
      catalogGongfengProject(repo) === undefined ||
      !matchesGongfengRead(repo, hint, current.data))
  )
}

function projectReadScope(repo: Repo | null | undefined, hostScope: string | null | undefined) {
  const remote = repo?.gitRemoteIdentity
  if (hostScope === null || remote === undefined) {
    return hostScope
  }
  return JSON.stringify([
    hostScope,
    repo?.path,
    remote?.remoteName,
    remote?.canonicalKey,
    remote && normalizeGitRemoteUrl(remote.remoteUrl),
    remote?.originCanonicalKey,
    catalogGongfengProject(repo)
  ])
}

export function folderGongfengReviewScope(
  repo: Repo | null | undefined,
  hosts?: ReadonlyMap<string, string | null>
) {
  const env = gongfengReviewEnvironmentId(repo)
  return projectReadScope(repo, env ? (hosts?.get(env) ?? null) : undefined)
}

export function repoGongfengReviewScope(
  repo: Repo | null | undefined,
  environments: readonly PublicKnownRuntimeEnvironment[],
  statuses: RuntimeStatuses
) {
  const environmentId = gongfengReviewEnvironmentId(repo)
  const hostScope = environmentId
    ? gongfengReviewScope(
        environments.find((env) => env.id === environmentId),
        statuses
      )
    : undefined
  return projectReadScope(repo, hostScope)
}

export function currentRepoGongfengReviewScope(
  repo: Repo | undefined,
  repos: readonly Repo[],
  environments: readonly PublicKnownRuntimeEnvironment[],
  statuses: RuntimeStatuses,
  repoPath: string,
  options?: HostedReviewFetchOptions
): string | null | undefined {
  const current = findHostedReviewRepoForFetch(repos, repoPath, options)
  return repo && !current ? null : repoGongfengReviewScope(current, environments, statuses)
}

export function currentGongfengReviewEntry<
  T extends { gongfengReadScope?: string; gongfengCheckoutHead?: string | null }
>(
  entry: T | undefined,
  scope: string | null | undefined,
  head: string | null | undefined
): T | undefined {
  return entry &&
    scope !== null &&
    entry.gongfengReadScope === scope &&
    (!head || entry.gongfengCheckoutHead === undefined || entry.gongfengCheckoutHead === head)
    ? entry
    : undefined
}
