import type {
  CreateHostedReviewResult,
  CreateStackedHostedReviewResult,
  HostedReviewCreationEligibility,
  HostedReviewCreationEligibilityArgs
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { AppState } from '../../types'
import type { HostedReviewSlice } from './hosted-review'
import { deferAsyncActions } from '../../lazy-async-slice-actions'
import { catalogReviewOrigin } from './hosted-review-origin'
import { createPairedGongfengReview } from './paired-gongfeng-review-creation'
import { createPairedHostedReviewEligibility } from './paired-hosted-review-eligibility'
import {
  runtimeStatusSubscriptionsFor,
  type RuntimeStatusStore
} from '../runtime-status/views/runtime-status-subscriptions'
import { repoGongfengReviewScope } from './gongfeng-review-scope'
import type { RendererReviewEligibility } from './gongfeng-form-owner'
import {
  findHostedReviewRepoForFetch,
  hostedReviewRepoOwnerTarget,
  withCreationEligibilityTimeout
} from './hosted-review-cache-state'

export type CurrentOwnerScope = (
  repoPath: string,
  repoId?: string | null,
  repoOwnerExecutionHostId?: string
) => string | null | undefined

/** Gongfeng's paired eligibility reader and form-bound creation, on the upstream deferred-action contract. */
export function createHostedReviewCreationWiring(get: () => AppState, store: RuntimeStatusStore) {
  const pairedGongfeng = createPairedGongfengReview()
  const readPairedEligibility = createPairedHostedReviewEligibility(pairedGongfeng.observeRead)
  const readRuntimeStatuses = () => runtimeStatusSubscriptionsFor(store).readStatuses()
  const currentOwnerScope: CurrentOwnerScope = (repoPath, repoId, repoOwnerExecutionHostId) => {
    const state = get()
    const repo = findHostedReviewRepoForFetch(state.repos, repoPath, {
      repoId: repoId ?? undefined,
      repoOwnerExecutionHostId
    })
    return repo && repoGongfengReviewScope(repo, state.runtimeEnvironments, readRuntimeStatuses())
  }
  const getHostedReviewCreationEligibility = async (
    args: HostedReviewCreationEligibilityArgs
  ): Promise<RendererReviewEligibility> => {
    const repo = findHostedReviewRepoForFetch(get().repos, args.repoPath, args)
    const target = hostedReviewRepoOwnerTarget(repo)
    const origin = catalogReviewOrigin(repo)
    const linkedGongfeng = args.linkedGongfengMR != null
    const unavailable: HostedReviewCreationEligibility = {
      provider: linkedGongfeng || origin === 'gongfeng' ? 'gongfeng' : 'unsupported',
      review: null,
      canCreate: false,
      blockedReason: 'unsupported_provider',
      nextAction: null,
      reviewLookupOutcome: 'unavailable'
    }
    if ((linkedGongfeng || origin === 'gongfeng') && repo?.connectionId) {
      return unavailable
    }
    if (target.kind === 'environment') {
      return readPairedEligibility(
        target,
        repo?.id ?? args.repoPath,
        origin,
        args,
        () => currentOwnerScope(args.repoPath, args.repoId, args.repoOwnerExecutionHostId),
        unavailable
      )
    }
    return withCreationEligibilityTimeout(
      window.api.hostedReview.getCreationEligibility({
        ...args,
        repoId: repo?.id ?? args.repoId,
        connectionId: repo?.connectionId ?? null
      })
    )
  }
  return {
    getHostedReviewCreationEligibility,
    ...deferAsyncActions(
      () =>
        import('./paired-gongfeng-creation-wiring').then((m) =>
          m.createHostedReviewCreationWithPairedGongfeng(get, pairedGongfeng, currentOwnerScope)
        ),
      ['createHostedReview', 'createStackedHostedReview'] as const
    ),
    pairedGongfeng,
    readRuntimeStatuses
  } satisfies Pick<
    HostedReviewSlice,
    'getHostedReviewCreationEligibility' | 'createHostedReview' | 'createStackedHostedReview'
  > & {
    getHostedReviewCreationEligibility: (
      args: HostedReviewCreationEligibilityArgs
    ) => Promise<RendererReviewEligibility>
    createHostedReview: (
      repoPath: string,
      input: Parameters<HostedReviewSlice['createHostedReview']>[1]
    ) => Promise<CreateHostedReviewResult>
    createStackedHostedReview: (
      repoPath: string,
      input: Parameters<HostedReviewSlice['createStackedHostedReview']>[1]
    ) => Promise<CreateStackedHostedReviewResult>
    pairedGongfeng: ReturnType<typeof createPairedGongfengReview>
    readRuntimeStatuses: () => ReturnType<
      ReturnType<typeof runtimeStatusSubscriptionsFor>['readStatuses']
    >
  }
}
