import { branchObservation } from './paired-gongfeng-review-readback'
import type { createPairedGongfengReview } from './paired-gongfeng-review-creation'
import type { pairedHostedReviewRoute } from './hosted-review-origin'
import { clearHostedReviewConflictingPrCache } from './hosted-review-pr-cache'
import {
  hasNewerHostedReviewCacheEntry,
  withHostedReviewCacheEntry,
  type HostedReviewCacheEntry,
  type HostedReviewFetchOptions
} from './hosted-review-cache-state'
import type { LinkedReviewHints } from './hosted-review-cache-identity'
import type { CnbHostedReviewCacheScope } from './cnb-hosted-review-cache-scope'
import type { AppState } from '../../types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  HostedReviewForBranchOutcome,
  HostedReviewInfo
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'

type PublishHostedReviewLookupArgs = {
  cacheKey: string
  requestStartedAt: number
  requestStartedEntry: HostedReviewCacheEntry<HostedReviewInfo> | undefined
  target: RuntimeClientTarget
  route: Awaited<ReturnType<typeof pairedHostedReviewRoute>> | undefined
  pairedGongfeng: ReturnType<typeof createPairedGongfengReview>
  repo: Repo | undefined
  repoPath: string
  branch: string
  generation: number
  options: (HostedReviewFetchOptions & LinkedReviewHints) | undefined
  hintKey: string
  absent: boolean
  scoped: boolean
  stamp: { gongfengCheckoutHead: string | null; gongfengReadScope: string | undefined }
  cnbScope: CnbHostedReviewCacheScope | undefined
  review: HostedReviewInfo | null
  readOutcome: HostedReviewForBranchOutcome['readOutcome']
  gongfengError: HostedReviewForBranchOutcome['gongfengError']
}

export function publishHostedReviewLookupResult(
  state: AppState,
  args: PublishHostedReviewLookupArgs
): AppState | Partial<AppState> {
  const {
    cacheKey,
    requestStartedAt,
    requestStartedEntry,
    target,
    route,
    pairedGongfeng,
    repo,
    repoPath,
    branch,
    generation,
    options,
    hintKey,
    absent,
    scoped,
    stamp,
    cnbScope,
    review,
    readOutcome,
    gongfengError
  } = args
  if (
    hasNewerHostedReviewCacheEntry(
      state.hostedReviewCache,
      cacheKey,
      requestStartedAt,
      requestStartedEntry
    )
  ) {
    return state
  }
  const observation =
    readOutcome === 'provider' && !gongfengError && review && branchObservation(review)
  if (
    target.kind === 'environment' &&
    route?.execution?.expectedEnvironmentRuntimeId &&
    observation
  ) {
    pairedGongfeng.observeRead({
      environmentId: target.environmentId,
      execution: route.execution,
      repo: repo?.id ?? options?.repoId ?? repoPath,
      branch,
      generation,
      observation
    })
  }
  const currentPRCache = state.prCache ?? {}
  const prCache = options?.exactReviewKey
    ? currentPRCache
    : clearHostedReviewConflictingPrCache({
        cache: currentPRCache,
        review,
        repoPath,
        repoId: options?.repoId ?? repo?.id,
        branch,
        settings: state.settings,
        repo
      })
  return {
    ...(prCache === currentPRCache ? {} : { prCache }),
    hostedReviewCache: withHostedReviewCacheEntry(state.hostedReviewCache, cacheKey, {
      ...(absent && { providerConfirmedAbsent: true }),
      ...(scoped && stamp),
      ...(gongfengError ? { gongfengError } : {}),
      data: review,
      fetchedAt: Date.now(),
      ...(cnbScope ? { cnbScope } : {}),
      linkedReviewHintKey: hintKey,
      providerReadGeneration:
        readOutcome === 'provider'
          ? generation
          : state.hostedReviewCache[cacheKey]?.providerReadGeneration,
      ...(review?.provider === 'github' &&
      options?.linkedGitHubPR == null &&
      options?.linkedGitLabMR == null &&
      options?.linkedBitbucketPR == null &&
      options?.linkedAzureDevOpsPR == null &&
      options?.linkedGongfengMR == null &&
      options?.linkedGiteaPR == null
        ? { branchLookupGitHubPRNumber: review.number }
        : {})
    })
  }
}

export function recordFailedHostedReviewLookup(
  state: AppState,
  args: {
    cacheKey: string
    cnbScope?: CnbHostedReviewCacheScope
    gongfeng: boolean
    gongfengScope: string | null | undefined
    target: RuntimeClientTarget
  }
): AppState | Pick<AppState, 'hostedReviewCache'> {
  const { cacheKey, cnbScope, gongfeng, gongfengScope, target } = args
  if (cnbScope) {
    const entry = state.hostedReviewCache[cacheKey]
    if (entry?.cnbScope?.key !== cnbScope.key) {
      return state
    }
    const hostedReviewCache = { ...state.hostedReviewCache }
    delete hostedReviewCache[cacheKey]
    return { hostedReviewCache }
  }
  if (!gongfeng) {
    return state
  }
  return {
    hostedReviewCache: withHostedReviewCacheEntry(state.hostedReviewCache, cacheKey, {
      data: null,
      fetchedAt: 0,
      gongfengReadScope: gongfengScope ?? undefined,
      gongfengError: target.kind === 'environment' ? 'disconnected' : 'unavailable'
    })
  }
}
