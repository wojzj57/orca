import { translate } from '@/i18n/i18n'
import { hostedReviewHostUpdateMessage } from '@/i18n/hosted-review-localized-copy'
import { STACKED_REVIEW_FAILURE_COPY } from '../../../../../shared/source-control/hosted-review/stacked-hosted-review-failure-copy'
import { hostedReviewBaseNeedsExactRefSupport } from '../../../../../shared/source-control/hosted-review/hosted-review-refs'
import { HOSTED_REVIEW_EXACT_BASE_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type {
  CreateHostedReviewResult,
  CreateStackedHostedReviewResult
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { runtimeEnvironmentPairingChangedError } from '@/runtime/rpc/environment-revisions/runtime-environment-pairing-refresh'
import { runtimeEnvironmentCapabilityProof } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import type { AppState } from '../../types'
import type { HostedReviewSlice } from './hosted-review'
import { createHostedReviewCreation } from './hosted-review-creation'
import { gongfengFormHostChanged } from './gongfeng-form-owner'
import { catalogReviewOrigin, pairedHostedReviewRoute } from './hosted-review-origin'
import type { createPairedGongfengReview } from './paired-gongfeng-review-creation'
import {
  findHostedReviewRepoForFetch,
  hostedReviewRepoOwnerTarget
} from './hosted-review-cache-state'

type CurrentOwnerScope = (
  repoPath: string,
  repoId?: string | null,
  repoOwnerExecutionHostId?: string
) => string | null | undefined

type CreationResult = CreateHostedReviewResult | CreateStackedHostedReviewResult

/** Gongfeng writes still use the form-bound paired reader; other writes follow upstream creation. */
export function createHostedReviewCreationWithPairedGongfeng(
  get: () => AppState,
  pairedGongfeng: ReturnType<typeof createPairedGongfengReview>,
  currentOwnerScope: CurrentOwnerScope
): Pick<HostedReviewSlice, 'createHostedReview' | 'createStackedHostedReview'> {
  const upstream = createHostedReviewCreation(get)
  const create = async (
    repoPath: string,
    input: Parameters<HostedReviewSlice['createHostedReview']>[1],
    stacked: boolean
  ): Promise<CreationResult> => {
    if (stacked && input.provider === 'gongfeng') {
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
    const { gongfengFormOwner: owner, ...hostedReviewInput } = input
    const repo = findHostedReviewRepoForFetch(get().repos, repoPath, {
      repoId: input.repoId ?? undefined,
      repoOwnerExecutionHostId: input.repoOwnerExecutionHostId
    })
    const target = hostedReviewRepoOwnerTarget(repo)
    if (owner && (target.kind !== 'environment' || owner.environmentId !== target.environmentId)) {
      return gongfengFormHostChanged()
    }
    const origin = catalogReviewOrigin(repo)
    if (!stacked && input.provider === 'gongfeng' && target.kind === 'environment') {
      const {
        repoId: _repoId,
        repoOwnerExecutionHostId: _ownerHostId,
        worktreePath,
        ...runtimeInput
      } = hostedReviewInput
      return pairedGongfeng.create(
        target,
        {
          repo: repo?.id ?? repoPath,
          ...(worktreePath ? { worktree: `path:${worktreePath}` } : {}),
          ...runtimeInput
        },
        owner,
        () => currentOwnerScope(repoPath, input.repoId, input.repoOwnerExecutionHostId)
      )
    }
    const route =
      target.kind === 'environment'
        ? await pairedHostedReviewRoute(target, origin, false, input.worktreePath ?? repoPath)
        : undefined
    if (route && !route.supported) {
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
    if (route && hostedReviewBaseNeedsExactRefSupport(input.base)) {
      const proof = await runtimeEnvironmentCapabilityProof(
        target.kind === 'environment' ? target.environmentId : '',
        HOSTED_REVIEW_EXACT_BASE_RUNTIME_CAPABILITY
      )
      if (
        proof.pairingRevision !== route.execution.expectedEnvironmentPairingRevision ||
        (route.execution.expectedEnvironmentRuntimeId &&
          proof.runtimeId !== route.execution.expectedEnvironmentRuntimeId)
      ) {
        throw runtimeEnvironmentPairingChangedError()
      }
    }
    return stacked
      ? upstream.createStackedHostedReview(repoPath, hostedReviewInput)
      : upstream.createHostedReview(repoPath, hostedReviewInput)
  }
  return {
    createHostedReview: async (repoPath, input) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the non-stacked branch returns createHostedReview's result.
      return (await create(repoPath, input, false)) as CreateHostedReviewResult
    },
    createStackedHostedReview: async (repoPath, input) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stacked branch returns createStackedHostedReview's result.
      return (await create(repoPath, input, true)) as CreateStackedHostedReviewResult
    }
  }
}
