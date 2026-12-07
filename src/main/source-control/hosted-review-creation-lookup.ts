import type { GongfengCreateIdentity } from '../../shared/gongfeng/gongfeng-review-binding'
import type {
  HostedReviewProvider,
  HostedReviewCreationEligibility,
  HostedReviewLookupOutcome
} from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { getHostedReviewForBranch } from './hosted-review'
import { GongfengError } from '../gongfeng/gongfeng-error'
import { getGongfengBranchHead } from '../gongfeng/gongfeng-client'
import { getGongfengReviewForBranch, resolveGongfengBase } from './gongfeng-review-lookup'
import type { HostedReviewCreationEligibilityInput } from './hosted-review-creation'
import { hostedReviewExecutionContext } from './hosted-review-creation-git-state'

export async function lookupHostedReviewForCreation(
  args: HostedReviewCreationEligibilityInput,
  provider: HostedReviewProvider,
  branch: string,
  baseBranch: string | null,
  requestedBase?: string
) {
  let review: Awaited<ReturnType<typeof getHostedReviewForBranch>> = null
  // Preserve lookup uncertainty separately from authoritative absence.
  let lookupFailed = false
  let gongfengBlocked: HostedReviewCreationEligibility['blockedReason'] = null
  let gongfengCreateIdentity: GongfengCreateIdentity | undefined
  let sourceBranch = branch
  try {
    if (provider === 'gongfeng') {
      const found = await getGongfengReviewForBranch({
        ...args,
        branch,
        creationBaseBranch: baseBranch ?? undefined,
        linkedGongfengMR: args.linkedGongfengMR
      })
      if (found.source) {
        gongfengCreateIdentity = {
          projectId: found.project.id,
          projectPath: found.project.path,
          sourceProjectId: found.source.projectId,
          sourceBranch: found.source.branch,
          headSha: found.source.headSha
        }
      }
      review = found.review
      sourceBranch = found.source?.branch ?? branch
      if (
        found.source?.projectId !== found.project.id ||
        (requestedBase && !(await resolveGongfengBase(args, requestedBase, found.project)))
      ) {
        gongfengBlocked = 'fork_head_unsupported'
      } else if (found.source && !found.source.pushed) {
        gongfengBlocked = (args.behind ?? 0) > 0 ? 'needs_sync' : 'needs_push'
      } else if (baseBranch && !review) {
        try {
          await getGongfengBranchHead(args, found.project.id, baseBranch)
        } catch (error) {
          if (!(error instanceof GongfengError) || error.code !== 'not-found') {
            throw error
          }
          gongfengBlocked = 'base_not_on_remote'
        }
      }
    } else {
      review = await getHostedReviewForBranch({
        repoPath: args.repoPath,
        branch,
        ...(provider === 'gitea' && baseBranch ? { creationBaseBranch: baseBranch } : {}),
        linkedGitHubPR: args.linkedGitHubPR ?? null,
        fallbackGitHubPR: args.linkedGitHubPR == null ? (args.fallbackGitHubPR ?? null) : null,
        linkedGitLabMR: args.linkedGitLabMR ?? null,
        linkedBitbucketPR: args.linkedBitbucketPR ?? null,
        linkedAzureDevOpsPR: args.linkedAzureDevOpsPR ?? null,
        linkedGongfengMR: args.linkedGongfengMR ?? null,
        linkedGiteaPR: args.linkedGiteaPR ?? null,
        currentHeadOid: args.currentHeadOid ?? null,
        executionHostId: args.executionHostId,
        // The acted-on worktree earns active pacing so external review creation promptly blocks duplicates (#11532).
        active: true,
        requireFreshAbsence: true,
        ...hostedReviewExecutionContext(args)
      })
    }
  } catch (error) {
    if (error instanceof GongfengError && error.code === 'forbidden') {
      gongfengBlocked = 'forbidden'
    }
    if (error instanceof GongfengError && error.code === 'signed-out') {
      gongfengBlocked = 'auth_required'
    }
    // Record unavailable and continue eligibility; do not turn failed lookup into no review.
    lookupFailed = true
    console.warn('Hosted review lookup failed; treating existing-review as unavailable:', error)
  }

  const reviewLookupOutcome: HostedReviewLookupOutcome = review
    ? 'found'
    : lookupFailed
      ? 'unavailable'
      : 'not_found'
  return {
    review,
    lookupFailed,
    sourceBranch,
    gongfengBlocked,
    gongfengForm: gongfengCreateIdentity && {
      gongfengCreateIdentity,
      gongfengProjectPath: gongfengCreateIdentity.projectPath
    },
    reviewLookupOutcome
  }
}
