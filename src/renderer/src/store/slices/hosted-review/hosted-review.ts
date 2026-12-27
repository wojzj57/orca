import type { StateCreator } from 'zustand'
import { createHostedReviewCreationWiring } from './hosted-review-creation-wiring'
import { readTaskFolderHostedReview } from './hosted-review-task-folder-read'
import type {
  CreateHostedReviewResult,
  CreateStackedHostedReviewResult,
  HostedReviewCreationEligibilityArgs,
  HostedReviewForBranchOutcome,
  HostedReviewInfo
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { catalogReviewOrigin, pairedHostedReviewRoute } from './hosted-review-origin'
import {
  publishHostedReviewLookupResult,
  recordFailedHostedReviewLookup
} from './hosted-review-cache-publication'
import {
  currentGongfengReviewEntry,
  currentRepoGongfengReviewScope,
  matchesGongfengRead,
  repoGongfengReviewScope
} from './gongfeng-review-scope'
import type { RendererReviewEligibility } from './gongfeng-form-owner'
import { needsHostedReviewRefetch } from './hosted-review-cache-freshness'
import { createRuntimeRpcAbortError } from '@/runtime/rpc/calls/abortable-runtime-environment-call'
import type { AppState } from '../../types'
import { nextLookupGeneration } from './refresh/lookup-generation-sequence'
import { linkedReviewHintKey, type LinkedReviewHints } from './hosted-review-cache-identity'
import {
  findHostedReviewRepoForFetch,
  hostedReviewLookupCacheKey,
  hostedReviewOwnerIpcArgs,
  hostedReviewCallerSettlement,
  hostedReviewBranchLookupArgs,
  isFreshHostedReview,
  requestHostedReviewForBranch,
  hostedReviewRepoOwnerTarget,
  type CreateHostedReviewStoreInput,
  type CreateStackedHostedReviewStoreInput,
  type HostedReviewCacheEntry,
  type HostedReviewFetchOptions
} from './hosted-review-cache-state'
import {
  cnbHostedReviewScopeInputsChanged,
  getCnbHostedReviewCacheScope,
  isCnbHostedReviewScopeCurrent
} from './cnb-hosted-review-cache-scope'
import { scheduleCnbHostedReviewRead } from './cnb-hosted-review-read-lane'
import {
  canJoinHostedReviewFlight,
  hostedReviewRequestKey,
  hostedReviewRequestGenerations as requestGenerations,
  inflightHostedReviewRequests,
  queueHostedReviewRevalidation,
  registerInflightHostedReviewRequest,
  releaseHostedReviewRequest
} from './hosted-review-request-state'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

/** Task-folder members can be path-only; route their read to the owning runtime's own cache. */
type HostedReviewTaskFolderRoute = {
  taskFolderRoute?: { target: RuntimeClientTarget; worktreeId: string }
}

export type HostedReviewSlice = {
  hostedReviewCache: Record<string, HostedReviewCacheEntry<HostedReviewInfo>>
  getHostedReviewCreationEligibility: (
    args: HostedReviewCreationEligibilityArgs
  ) => Promise<RendererReviewEligibility>
  createHostedReview: (
    repoPath: string,
    input: CreateHostedReviewStoreInput
  ) => Promise<CreateHostedReviewResult>
  createStackedHostedReview: (
    repoPath: string,
    input: CreateStackedHostedReviewStoreInput
  ) => Promise<CreateStackedHostedReviewResult>
  fetchHostedReviewForBranch: (
    repoPath: string,
    branch: string,
    options?: HostedReviewFetchOptions & LinkedReviewHints & HostedReviewTaskFolderRoute
  ) => Promise<HostedReviewInfo | null>
}

export const createHostedReviewSlice: StateCreator<AppState, [], [], HostedReviewSlice> = (
  set,
  get,
  store
) => {
  const { pairedGongfeng, readRuntimeStatuses, ...creationWiring } =
    createHostedReviewCreationWiring(get, store)
  return {
    hostedReviewCache: {},
    ...creationWiring,
    fetchHostedReviewForBranch
  }
  async function fetchHostedReviewForBranch(
    repoPath: string,
    branch: string,
    options?: Parameters<HostedReviewSlice['fetchHostedReviewForBranch']>[2]
  ): Promise<HostedReviewInfo | null> {
    if (options?.taskFolderRoute) {
      return readTaskFolderHostedReview(repoPath, branch, options.taskFolderRoute, options)
    }
    const repo = findHostedReviewRepoForFetch(get().repos, repoPath, options)
    if (repo === null) {
      return null
    }
    const target = hostedReviewRepoOwnerTarget(repo)
    const scope = repoGongfengReviewScope(repo, get().runtimeEnvironments, readRuntimeStatuses())
    const readScope = () => {
      const state = get()
      return currentRepoGongfengReviewScope(
        repo,
        state.repos,
        state.runtimeEnvironments,
        readRuntimeStatuses(),
        repoPath,
        options
      )
    }
    const cacheKey = hostedReviewLookupCacheKey(repoPath, branch, get().settings, repo, options)
    const cached = get().hostedReviewCache[cacheKey]
    const origin = catalogReviewOrigin(repo)
    const linkedGongfeng = options?.linkedGongfengMR != null
    const gongfeng =
      linkedGongfeng || origin === 'gongfeng' || cached?.data?.provider === 'gongfeng'
    const cnbScope = getCnbHostedReviewCacheScope(repo, get())
    const hintKey = linkedReviewHintKey(options)
    if (gongfeng && scope === null) {
      return null
    }
    const requestKey = hostedReviewRequestKey(
      cacheKey,
      JSON.stringify([hintKey, scope, cnbScope?.key])
    )
    const needsRefetch = needsHostedReviewRefetch(cached, repo, scope, gongfeng, hintKey, options)
    if (
      !cnbScope &&
      cached?.data?.provider !== 'cnb' &&
      !options?.userRefresh &&
      !options?.force &&
      !needsRefetch &&
      isFreshHostedReview(cached)
    ) {
      return cached.data
    }

    const currentHeadOid = options?.currentHeadOid ?? null
    const inflightRequest = inflightHostedReviewRequests.get(requestKey)
    const settleForCaller = hostedReviewCallerSettlement(() => {
      if (scope !== readScope()) {
        return undefined
      }
      const entry = get().hostedReviewCache[cacheKey]
      return cnbScope || entry?.data?.provider === 'cnb'
        ? undefined
        : gongfeng || entry?.data?.provider === 'gongfeng'
          ? currentGongfengReviewEntry(entry, scope, options?.currentHeadOid)
          : entry
    }, options)
    const startRequest = (): Promise<HostedReviewInfo | null> => {
      const generation = nextLookupGeneration()
      const requestStartedAt = Date.now()
      requestGenerations.set(cacheKey, generation)
      let scopeChanged = false
      const unsubscribe = cnbScope
        ? store.subscribe((state, previous) => {
            if (cnbHostedReviewScopeInputsChanged(previous, state)) {
              scopeChanged ||= !isCnbHostedReviewScopeCurrent(cnbScope, state)
            }
          })
        : undefined
      const isCurrentCnbRequest = () =>
        !options?.signal?.aborted &&
        !scopeChanged &&
        (!cnbScope || isCnbHostedReviewScopeCurrent(cnbScope, get())) &&
        requestGenerations.get(cacheKey) === generation
      if (options?.exactReviewKey && cached) {
        set((state) => ({
          hostedReviewCache: {
            ...state.hostedReviewCache,
            [cacheKey]: { ...cached, stale: true }
          }
        }))
      }
      const requestStartedEntry = get().hostedReviewCache[cacheKey]
      const request = (async () => {
        try {
          const args = hostedReviewBranchLookupArgs(branch, options)
          const route =
            target.kind === 'environment'
              ? await pairedHostedReviewRoute(
                  target,
                  origin,
                  linkedGongfeng,
                  repoPath,
                  currentHeadOid,
                  options?.background || options?.admissionTier === 'background'
                )
              : undefined
          const routeError =
            (linkedGongfeng || origin === 'gongfeng') && repo?.connectionId
              ? ('unsupported-scope' as const)
              : route && !route.supported
                ? ('unsupported-runtime' as const)
                : undefined
          const result: HostedReviewForBranchOutcome = routeError
            ? {
                review: null,
                readOutcome: 'cached',
                gongfengError: routeError
              }
            : await requestHostedReviewForBranch(
                target,
                { repo: repo?.id ?? options?.repoId ?? repoPath, repoPath, ...args },
                { repoPath, ...hostedReviewOwnerIpcArgs(options), ...args },
                options?.background,
                route?.execution
              )
          const { review, readOutcome, gongfengError }: HostedReviewForBranchOutcome =
            result.review && !matchesGongfengRead(repo, options?.linkedGongfengMR, result.review)
              ? { review: null, readOutcome: 'cached', gongfengError: 'identity-mismatch' }
              : result
          if (cnbScope && !isCurrentCnbRequest()) {
            throw createRuntimeRpcAbortError()
          }
          if (cnbScope && (readOutcome !== 'provider' || (review && review.provider !== 'cnb'))) {
            throw new Error('CNB review lookup did not return a current provider read')
          }
          if (!cnbScope && review?.provider === 'cnb') {
            return null
          }
          const absent = !review && !gongfengError && readOutcome === 'provider'
          const scoped = Boolean(
            gongfeng || review?.provider === 'gongfeng' || gongfengError || absent
          )
          if ((scoped && scope === null) || scope !== readScope()) {
            return null
          }
          const stamp = {
            gongfengCheckoutHead: currentHeadOid,
            gongfengReadScope: scope ?? undefined
          }
          if (
            requestGenerations.get(cacheKey) === generation &&
            (!cnbScope || isCurrentCnbRequest())
          ) {
            set((state) =>
              publishHostedReviewLookupResult(state, {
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
              })
            )
          }
          return review
        } catch (error) {
          if (cnbScope && !isCurrentCnbRequest()) {
            throw createRuntimeRpcAbortError()
          }
          const currentGongfengRead =
            gongfeng && scope === readScope() && requestGenerations.get(cacheKey) === generation
          if (currentGongfengRead || cnbScope) {
            set((state) =>
              recordFailedHostedReviewLookup(state, {
                cacheKey,
                cnbScope,
                gongfeng: currentGongfengRead,
                gongfengScope: scope,
                target
              })
            )
          }
          console.error('Failed to fetch hosted review:', error)
          throw error
        } finally {
          unsubscribe?.()
          releaseHostedReviewRequest(requestKey, cacheKey, generation)
        }
      })()

      registerInflightHostedReviewRequest(requestKey, {
        promise: request,
        options,
        currentHeadOid,
        generation,
        startedAt: requestStartedAt
      })
      return request
    }

    if (
      !cnbScope &&
      !options?.userRefresh &&
      !options?.force &&
      !needsRefetch &&
      !gongfeng &&
      options?.staleWhileRevalidate &&
      cached !== undefined &&
      cached.data !== null &&
      cached.data.provider !== 'cnb'
    ) {
      queueHostedReviewRevalidation(requestKey, startRequest, inflightRequest)
      return cached.data
    }

    if (cnbScope) {
      return scheduleCnbHostedReviewRead(cacheKey, options?.userRefresh === true, async () => {
        if (options?.signal?.aborted || !isCnbHostedReviewScopeCurrent(cnbScope, get())) {
          return settleForCaller(Promise.reject(createRuntimeRpcAbortError()))
        }
        return settleForCaller(startRequest())
      })
    }

    if (inflightRequest && canJoinHostedReviewFlight(inflightRequest, options)) {
      return settleForCaller(inflightRequest.promise)
    }

    return settleForCaller(startRequest())
  }
}
