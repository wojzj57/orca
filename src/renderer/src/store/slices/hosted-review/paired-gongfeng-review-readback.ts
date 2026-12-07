import type { GongfengReviewReceipt } from '../../../../../shared/gongfeng/gongfeng-contracts'
import {
  gongfengReviewLink,
  type GongfengCreateIdentity
} from '../../../../../shared/gongfeng/gongfeng-review-binding'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  hostedReviewForBranchOutcome,
  type HostedReviewForBranchReply,
  type HostedReviewInfo,
  type HostedReviewSummary,
  type HostedReviewCreationEligibility,
  type CreateHostedReviewInput,
  type CreateHostedReviewResult
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { normalizeHostedReviewBaseRef } from '../../../../../shared/source-control/hosted-review/hosted-review-refs'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { alreadyExists, unconfirmedCreation } from './gongfeng-creation-receipt'

export type Target = Extract<RuntimeClientTarget, { kind: 'environment' }>
export type Params = CreateHostedReviewInput & { repo: string; worktree?: string }
export type Execution = {
  expectedEnvironmentRuntimeId: string
  expectedEnvironmentPairingRevision?: number
}

export function matchesCreatedReview(
  review: HostedReviewSummary,
  expected: GongfengCreateIdentity
) {
  const identity = review.gongfeng
  return (
    identity &&
    identity.projectId === expected.projectId &&
    identity.sourceProjectId === expected.sourceProjectId &&
    identity.sourceBranch === expected.sourceBranch &&
    Number.isSafeInteger(identity.globalId) &&
    identity.globalId > 0 &&
    identity.iid === review.number &&
    typeof review.url === 'string' &&
    gongfengReviewLink(review.url, identity)?.projectPath === expected.projectPath
  )
}

export function matchesReceipt(receipt: GongfengReviewReceipt, review: HostedReviewSummary) {
  return (
    review.gongfeng?.globalId === receipt.globalId &&
    review.number === receipt.iid &&
    review.gongfeng.iid === receipt.iid
  )
}

export type GongfengCreationObservation = {
  review: HostedReviewSummary
  baseBranch: string
  headSha?: string
  receipt?: GongfengReviewReceipt
}

export function branchObservation(
  review: HostedReviewInfo
): GongfengCreationObservation | undefined {
  if (review.provider === 'gongfeng' && review.baseRefName) {
    return {
      review,
      baseBranch: review.baseRefName,
      headSha: review.state === 'open' && !review.gongfengHeadError ? review.headSha : undefined,
      receipt: review.gongfengCreationReceipt
    }
  }
  return undefined
}

export function eligibilityObservation(
  eligibility: HostedReviewCreationEligibility | null
): GongfengCreationObservation | undefined {
  const identity = eligibility?.gongfengCreateIdentity
  if (
    eligibility?.provider === 'gongfeng' &&
    eligibility.reviewLookupOutcome === 'found' &&
    eligibility.defaultBaseRef &&
    identity &&
    eligibility.review &&
    matchesCreatedReview(eligibility.review, identity)
  ) {
    return {
      review: eligibility.review,
      baseBranch: normalizeHostedReviewBaseRef(eligibility.defaultBaseRef),
      headSha: identity.headSha
    }
  }
  return undefined
}

export async function confirmCreation(
  target: Target,
  params: Params,
  expected: GongfengCreateIdentity,
  execution: Execution,
  receipt?: GongfengReviewReceipt
): Promise<CreateHostedReviewResult> {
  if (receipt) {
    const reply = await callRuntimeRpc<HostedReviewForBranchReply>(
      target,
      'hostedReview.forBranch',
      {
        repo: params.repo,
        branch: params.head,
        reportReadOutcome: true,
        linkedGongfengMR: {
          projectPath: expected.projectPath,
          projectId: expected.projectId,
          globalId: receipt.globalId,
          iid: receipt.iid
        }
      },
      { timeoutMs: 30_000, ...execution }
    ).catch(() => null)
    const { review, readOutcome, gongfengError } = hostedReviewForBranchOutcome(reply)
    return readOutcome === 'provider' &&
      !gongfengError &&
      review?.provider === 'gongfeng' &&
      review.baseRefName === normalizeHostedReviewBaseRef(params.base) &&
      matchesCreatedReview(review, expected) &&
      matchesReceipt(receipt, review)
      ? alreadyExists(review)
      : unconfirmedCreation()
  }
  const eligibility = await callRuntimeRpc<HostedReviewCreationEligibility>(
    target,
    'hostedReview.getCreationEligibility',
    {
      repo: params.repo,
      worktree: params.worktree,
      branch: params.head,
      base: params.base,
      currentHeadOid: expected.headSha
    },
    { timeoutMs: 30_000, ...execution }
  ).catch(() => null)
  const observed = eligibilityObservation(eligibility)
  return observed &&
    observed.baseBranch === normalizeHostedReviewBaseRef(params.base) &&
    observed.headSha === expected.headSha &&
    matchesCreatedReview(observed.review, expected)
    ? alreadyExists(observed.review)
    : unconfirmedCreation()
}
