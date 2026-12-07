import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  hostedReviewForBranchOutcome,
  type HostedReviewForBranchReply,
  type HostedReviewInfo
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { isRuntimeHostContactRevoked } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { cnbRepoReadScopeKey, cnbTargetForRepo } from '@/runtime/repository-cnb/cnb-repo-location'
import type { AppState } from '../../types'
import { findHostedReviewRepoByPath } from './hosted-review-repo-by-path'
import type { HostedReviewCache } from './hosted-review-cache-state'

type CnbScopeState = Pick<AppState, 'projects' | 'settings' | 'runtimeStatusByEnvironmentId'>
type CnbScopeInputs = CnbScopeState & Pick<AppState, 'repos'>

export function assertExactCnbReviewNumber(
  review: HostedReviewInfo | null,
  linkedCnbPR: number | null | undefined
): void {
  if (
    linkedCnbPR != null &&
    review &&
    (review.provider !== 'cnb' || review.number !== linkedCnbPR)
  ) {
    throw new Error('The CNB review did not match the linked pull request')
  }
}

export function cnbOutcome(
  reply: HostedReviewForBranchReply,
  linkedCnbPR: number | null | undefined
) {
  const outcome = hostedReviewForBranchOutcome(reply)
  assertExactCnbReviewNumber(outcome.review, linkedCnbPR)
  return outcome
}

export type CnbHostedReviewCacheScope = {
  key: string
  repoId: string
  repoPath: string
  owner: ExecutionHostId
}

export function getCnbHostedReviewScopeKey(repo: Repo, state: CnbScopeState): string | null {
  const target = cnbTargetForRepo(repo, state)
  if (!target) {
    return null
  }
  const status =
    target.target.kind === 'environment'
      ? state.runtimeStatusByEnvironmentId?.get(target.target.environmentId)
      : undefined
  return JSON.stringify([
    cnbRepoReadScopeKey(repo, target, status),
    isRuntimeHostContactRevoked(status)
  ])
}

export function getCnbHostedReviewCacheScope(
  repo: Repo | undefined,
  state: CnbScopeState
): CnbHostedReviewCacheScope | undefined {
  const key = repo ? getCnbHostedReviewScopeKey(repo, state) : null
  return repo && key
    ? { key, repoId: repo.id, repoPath: repo.path, owner: getRepoExecutionHostId(repo) }
    : undefined
}

export function isCnbHostedReviewScopeCurrent(
  scope: CnbHostedReviewCacheScope,
  state: CnbScopeInputs
): boolean {
  const repo = findHostedReviewRepoByPath(state.repos, scope.repoPath, scope.repoId, scope.owner)
  return !!repo && getCnbHostedReviewScopeKey(repo, state) === scope.key
}

export function cnbHostedReviewScopeInputsChanged(
  previous: CnbScopeInputs,
  next: CnbScopeInputs
): boolean {
  return (
    previous.repos !== next.repos ||
    previous.projects !== next.projects ||
    previous.settings !== next.settings ||
    previous.runtimeStatusByEnvironmentId !== next.runtimeStatusByEnvironmentId
  )
}

export function pruneOldCnbHostedReviews(previous: AppState, next: AppState): HostedReviewCache {
  if (!cnbHostedReviewScopeInputsChanged(previous, next)) {
    return next.hostedReviewCache
  }
  let cache = next.hostedReviewCache
  for (const [key, entry] of Object.entries(cache ?? {})) {
    const scope = entry.cnbScope
    if (scope ? !isCnbHostedReviewScopeCurrent(scope, next) : entry.data?.provider === 'cnb') {
      if (cache === next.hostedReviewCache) {
        cache = { ...cache }
      }
      delete cache[key]
    }
  }
  return cache
}
