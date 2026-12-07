import { matchesGongfengReviewLink } from '../../../../../shared/gongfeng/gongfeng-review-binding'
import type {
  HostedReviewCreationEligibility,
  HostedReviewCreationEligibilityArgs
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { normalizeHostedReviewBaseRef } from '../../../../../shared/source-control/hosted-review/hosted-review-refs'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { gongfengFormOwner, type RendererReviewEligibility } from './gongfeng-form-owner'
import { pairedHostedReviewRoute, type catalogReviewOrigin } from './hosted-review-origin'
import type { createPairedGongfengReview } from './paired-gongfeng-review-creation'
import { eligibilityObservation, type Target } from './paired-gongfeng-review-readback'
import { nextLookupGeneration } from './refresh/lookup-generation-sequence'

export function createPairedHostedReviewEligibility(
  observeRead: ReturnType<typeof createPairedGongfengReview>['observeRead']
) {
  const latestReads = new Map<string, number>()
  return async function read(
    target: Target,
    repo: string,
    origin: ReturnType<typeof catalogReviewOrigin>,
    args: HostedReviewCreationEligibilityArgs,
    readScope: () => string | null | undefined,
    unavailable: HostedReviewCreationEligibility
  ): Promise<RendererReviewEligibility> {
    const { repoOwnerExecutionHostId: _ownerHostId, repoPath, worktreePath, ...runtimeArgs } = args
    const linked = args.linkedGongfengMR != null
    const branch = args.branch.replace(/^refs\/heads\//, '')
    const base = args.base ? normalizeHostedReviewBaseRef(args.base) : null
    const key = JSON.stringify([target.environmentId, repo, branch, base, args.linkedGongfengMR])
    const scope = readScope()
    const generation = nextLookupGeneration()
    latestReads.set(key, generation)
    try {
      const route = await pairedHostedReviewRoute(
        target,
        origin,
        linked,
        worktreePath ?? repoPath,
        args.currentHeadOid
      )
      if (!route.supported) {
        return { ...unavailable, blockedReason: 'host_update_required' }
      }
      const eligibility = await callRuntimeRpc<HostedReviewCreationEligibility>(
        target,
        'hostedReview.getCreationEligibility',
        { repo, ...(worktreePath ? { worktree: `path:${worktreePath}` } : {}), ...runtimeArgs },
        { timeoutMs: 30_000, ...route.execution }
      )
      const review = eligibility.review
      if (
        linked &&
        (eligibility.provider !== 'gongfeng' ||
          (review &&
            (review.number == null ||
              !matchesGongfengReviewLink(args.linkedGongfengMR, {
                ...review,
                number: review.number
              }))))
      ) {
        return unavailable
      }
      if (eligibility.provider === 'gongfeng') {
        const owner = gongfengFormOwner(target.environmentId, scope, route.execution)
        if (eligibility.canCreate) {
          return owner && scope === readScope() && eligibility.gongfengCreateIdentity
            ? { ...eligibility, gongfengFormOwner: owner }
            : { ...unavailable, provider: 'gongfeng', blockedReason: null }
        }
        // A linked lookup selects by MR id and does not constrain the target branch.
        if (owner && !linked && latestReads.get(key) === generation && scope === readScope()) {
          const observation = eligibilityObservation(eligibility)
          if (
            observation &&
            (!base || base === observation.baseBranch) &&
            (!args.currentHeadOid || args.currentHeadOid === observation.headSha)
          ) {
            observeRead({
              environmentId: target.environmentId,
              execution: route.execution,
              repo,
              branch,
              generation,
              observation
            })
          }
        }
      }
      return eligibility
    } finally {
      if (latestReads.get(key) === generation) {
        latestReads.delete(key)
      }
    }
  }
}
