import { catalogReviewOrigin, pairedHostedReviewRoute } from './hosted-review-origin'
import { gongfengFormHostChanged } from './gongfeng-form-owner'
import { repoGongfengReviewScope } from './gongfeng-review-scope'
import type { RuntimeStatuses } from '../runtime-status/views/runtime-status-subscriptions'
import { translate } from '@/i18n/i18n'
import { hostedReviewHostUpdateMessage } from '@/i18n/hosted-review-localized-copy'
import { runtimeEnvironmentPairingChangedError } from '@/runtime/rpc/environment-revisions/runtime-environment-pairing-refresh'
import { STACKED_REVIEW_FAILURE_COPY } from '../../../../../shared/source-control/hosted-review/stacked-hosted-review-failure-copy'
import type { createPairedGongfengReview } from './paired-gongfeng-review-creation'
import { createPairedHostedReviewEligibility } from './paired-hosted-review-eligibility'
import type { AppState } from '../../types'
import type { HostedReviewSlice } from './hosted-review'
import type {
  CreateHostedReviewInput,
  CreateHostedReviewResult,
  CreateStackedHostedReviewResult,
  HostedReviewCreationEligibility
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentCapabilityProof } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { hostedReviewBaseNeedsExactRefSupport } from '../../../../../shared/source-control/hosted-review/hosted-review-refs'
import { hostedReviewCreateReplyBudget } from '../../../../../shared/source-control/hosted-review/hosted-review-create-timeout'
import {
  HOSTED_REVIEW_EXACT_BASE_RUNTIME_CAPABILITY,
  HOSTED_REVIEW_EXACT_BASE_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  findHostedReviewRepoForFetch,
  withCreationEligibilityTimeout,
  hostedReviewRepoOwnerTarget
} from './hosted-review-cache-state'

async function callHostedReviewCreation<T>(
  target: Extract<RuntimeClientTarget, { kind: 'environment' }>,
  method: 'hostedReview.create' | 'hostedReview.createStacked',
  params: CreateHostedReviewInput & { repo: string; worktree?: string },
  timeoutMs: number,
  origin: ReturnType<typeof catalogReviewOrigin>,
  worktreePath: string
): Promise<T | Extract<CreateHostedReviewResult, { ok: false }>> {
  const route = await pairedHostedReviewRoute(target, origin, false, worktreePath)
  if (!route.supported) {
    return {
      ok: false,
      code: 'validation',
      reason: 'host_update_required',
      error: hostedReviewHostUpdateMessage()
    }
  }
  if (origin === 'gongfeng') {
    return {
      ok: false,
      code: 'validation',
      reason: 'gongfeng_form_changed',
      error: translate(
        'sourceControl.gongfengReview04.formChanged',
        'The Gongfeng project, push branch, or commit changed. Refresh the form and confirm the project and branches before creating the MR.'
      )
    }
  }
  const proof = hostedReviewBaseNeedsExactRefSupport(params.base)
    ? await runtimeEnvironmentCapabilityProof(
        target.environmentId,
        HOSTED_REVIEW_EXACT_BASE_RUNTIME_CAPABILITY
      )
    : undefined
  if (
    proof &&
    (proof.pairingRevision !== route.execution.expectedEnvironmentPairingRevision ||
      (route.execution.expectedEnvironmentRuntimeId &&
        proof.runtimeId !== route.execution.expectedEnvironmentRuntimeId))
  ) {
    throw runtimeEnvironmentPairingChangedError()
  }
  if (proof && !proof.supported) {
    return {
      ok: false,
      code: 'validation',
      error: HOSTED_REVIEW_EXACT_BASE_UPDATE_REQUIRED_MESSAGE
    }
  }
  return callRuntimeRpc<T>(target, method, params, {
    timeoutMs,
    ...hostedReviewCreateReplyBudget(params.provider),
    expectedEnvironmentPairingRevision: proof?.pairingRevision,
    expectedEnvironmentRuntimeId: proof?.runtimeId
  })
}

export function createHostedReviewCreation(
  get: () => AppState,
  pairedGongfeng: ReturnType<typeof createPairedGongfengReview>,
  readRuntimeStatuses: () => RuntimeStatuses
): Pick<
  HostedReviewSlice,
  'createHostedReview' | 'createStackedHostedReview' | 'getHostedReviewCreationEligibility'
> {
  const readPairedEligibility = createPairedHostedReviewEligibility(pairedGongfeng.observeRead)
  const currentOwnerScope = (
    repoPath: string,
    repoId?: string | null,
    repoOwnerExecutionHostId?: string
  ) => {
    const state = get()
    const repo = findHostedReviewRepoForFetch(state.repos, repoPath, {
      repoId: repoId ?? undefined,
      repoOwnerExecutionHostId
    })
    return repo && repoGongfengReviewScope(repo, state.runtimeEnvironments, readRuntimeStatuses())
  }
  return {
    getHostedReviewCreationEligibility: async (args) => {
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
    },

    createHostedReview: async (repoPath, input) => {
      const repo = findHostedReviewRepoForFetch(get().repos, repoPath, {
        repoId: input.repoId ?? undefined,
        repoOwnerExecutionHostId: input.repoOwnerExecutionHostId
      })
      if (!repo && input.gongfengFormOwner) {
        return gongfengFormHostChanged()
      }
      const target = hostedReviewRepoOwnerTarget(repo)
      const {
        repoId: inputRepoId,
        repoOwnerExecutionHostId: _ownerHostId,
        gongfengFormOwner: formOwner,
        ...hostedReviewInput
      } = input
      if (
        formOwner &&
        (target.kind !== 'environment' || formOwner.environmentId !== target.environmentId)
      ) {
        return gongfengFormHostChanged()
      }
      if (input.provider === 'gongfeng' && repo?.connectionId) {
        return {
          ok: false,
          code: 'validation',
          error: translate(
            'sourceControl.gongfengReview04.hostUnavailable',
            'The Gongfeng repository host is unavailable.'
          )
        }
      }
      if (target.kind === 'environment') {
        const { worktreePath, ...runtimeInput } = hostedReviewInput
        const params = {
          repo: repo?.id ?? repoPath,
          ...(worktreePath ? { worktree: `path:${worktreePath}` } : {}),
          ...runtimeInput
        }
        if (input.provider === 'gongfeng') {
          return pairedGongfeng.create(target, params, formOwner, () =>
            currentOwnerScope(repoPath, input.repoId, input.repoOwnerExecutionHostId)
          )
        }
        return callHostedReviewCreation<CreateHostedReviewResult>(
          target,
          'hostedReview.create',
          params,
          60_000,
          catalogReviewOrigin(repo),
          worktreePath ?? repoPath
        )
      }
      return window.api.hostedReview.create({
        repoPath,
        repoId: repo?.id ?? inputRepoId ?? undefined,
        connectionId: repo?.connectionId ?? null,
        ...hostedReviewInput
      })
    },

    createStackedHostedReview: async (repoPath, input) => {
      if (input.provider === 'gongfeng') {
        return {
          ok: false,
          code: 'unsupported_provider',
          reason: 'provider_not_supported',
          error: translate(
            'sourceControl.createReviewFailure.stacked.stackGithubOnly',
            STACKED_REVIEW_FAILURE_COPY.stack_github_only
          )
        }
      }
      const repo = findHostedReviewRepoForFetch(get().repos, repoPath, {
        repoId: input.repoId ?? undefined,
        repoOwnerExecutionHostId: input.repoOwnerExecutionHostId
      })
      const target = hostedReviewRepoOwnerTarget(repo)
      const {
        repoId: inputRepoId,
        repoOwnerExecutionHostId: _ownerHostId,
        ...hostedReviewInput
      } = input
      if (target.kind === 'environment') {
        const { worktreePath, ...runtimeInput } = hostedReviewInput
        return callHostedReviewCreation<CreateStackedHostedReviewResult>(
          target,
          'hostedReview.createStacked',
          {
            repo: repo?.id ?? repoPath,
            ...(worktreePath ? { worktree: `path:${worktreePath}` } : {}),
            ...runtimeInput
          },
          90_000,
          catalogReviewOrigin(repo),
          worktreePath ?? repoPath
        )
      }
      return window.api.hostedReview.createStacked({
        repoPath,
        repoId: repo?.id ?? inputRepoId ?? undefined,
        connectionId: repo?.connectionId ?? null,
        ...hostedReviewInput
      })
    }
  }
}
