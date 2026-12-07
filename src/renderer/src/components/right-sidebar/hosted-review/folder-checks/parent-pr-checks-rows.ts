import { gongfengReviewNumber } from '../../../../../../shared/gongfeng/gongfeng-review-binding'
import { parseCnbRepository } from '../../../../../../shared/cnb/identity/cnb-repository'
import { resolveReviewRepository } from '@/lib/source-control/review/review-owner'
import { folderGongfengReviewScope } from '@/store/slices/hosted-review/gongfeng-review-scope'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { isFolderRepo } from '../../../../../../shared/repository/repo-kind'
import { getWorktreeCardPrDisplay } from '@/components/sidebar/workspace-card/review/worktree-card-pr-display'
import { getWorktreeGitIdentityDisplay } from '../../../../../../shared/worktree/row-display/git-identity-display'
import { linkedReviewHintKey } from '@/store/slices/hosted-review/hosted-review-cache-identity'
import {
  PARENT_PR_CHECKS_GROUP_LABELS,
  PARENT_PR_CHECKS_GROUP_ORDER,
  type BuildParentPrChecksRowsArgs,
  type ParentPrChecksProjection,
  type ParentPrChecksRow,
  type ParentPrChecksSummary
} from './parent-pr-checks-row-types'
import {
  classifyParentPrChecksRowStatus,
  getCheckDetailNames,
  getRowCheckTone,
  getRowSummary,
  groupForRowStatus
} from './parent-pr-checks-row-status'
import { getParentGitHubCheckDetails } from './parent-pr-checks-github-pr-cache'
import {
  getReviewSnapshot,
  getLinkedReviewHints,
  hasLinkedReview,
  parentCnbChecksDetails
} from './parent-pr-checks-hosted-review-cache'

type ParentPrChecksRowSourceArgs = Omit<BuildParentPrChecksRowsArgs, 'repos'>

export function buildParentPrChecksProjection(
  args: BuildParentPrChecksRowsArgs
): ParentPrChecksProjection {
  const rows = args.worktrees.map((worktree) =>
    buildParentPrChecksRow({
      ...args,
      worktree,
      repo: resolveReviewRepository(args.repos, worktree)
    })
  )
  const groups = PARENT_PR_CHECKS_GROUP_ORDER.map((key) => ({
    key,
    label: PARENT_PR_CHECKS_GROUP_LABELS[key],
    rows: rows.filter((row) => row.group === key)
  })).filter((group) => group.rows.length > 0)
  return { rows, groups, summary: summarizeParentPrChecksRows(rows) }
}

export function buildParentPrChecksRows(
  args: ParentPrChecksRowSourceArgs & { repoById: ReadonlyMap<string, Repo> }
): ParentPrChecksRow[] {
  return args.worktrees.map((worktree) =>
    buildParentPrChecksRow({
      ...args,
      worktree,
      repo: args.repoById.get(worktree.repoId) ?? null
    })
  )
}

export function summarizeParentPrChecksRows(
  rows: readonly ParentPrChecksRow[]
): ParentPrChecksSummary {
  return {
    attached: rows.length,
    knownReview: rows.filter((row) => row.reviewLabel !== null && row.status !== 'noReview').length,
    failing: rows.filter((row) => row.group === 'needsAttention').length,
    pending: rows.filter((row) => row.group === 'pending').length,
    passing: rows.filter((row) => row.group === 'passing').length,
    noPr: rows.filter((row) => row.status === 'noReview').length,
    unknown: rows.filter((row) =>
      [
        'notFetched',
        'loading',
        'linkedDetailsUnavailable',
        'refreshError',
        'unsupported',
        'unavailable'
      ].includes(row.status)
    ).length
  }
}

export function getParentPrChecksRefreshIdentity(
  worktree: Worktree,
  repo: Repo | null,
  branch: string | null,
  scope?: string | null
): string {
  return [
    scope ?? '',
    worktree.id,
    worktree.instanceId ?? '',
    worktree.hostId ?? '',
    worktree.runtimeOwnerEnvironmentId ?? '',
    worktree.head ?? '',
    repo?.executionHostId ?? '',
    repo?.connectionId ?? '',
    repo?.path ?? '',
    repo?.gitRemoteIdentity?.canonicalKey ?? '',
    worktree.pushTarget?.remoteUrl ?? '',
    worktree.pushTarget?.branchName ?? '',
    repo?.id ?? worktree.repoId,
    branch ?? '',
    linkedReviewHintKey(getLinkedReviewHints(worktree, repo)),
    ...(parseCnbRepository(repo?.gitRemoteIdentity?.remoteUrl ?? '') ? [worktree.head ?? ''] : [])
  ].join('::')
}

function buildParentPrChecksRow(
  args: ParentPrChecksRowSourceArgs & { worktree: Worktree; repo: Repo | null }
): ParentPrChecksRow {
  const branch = getBranchName(args.worktree)
  const scope = folderGongfengReviewScope(args.repo, args.reviewScopes)
  const refreshIdentity = getParentPrChecksRefreshIdentity(args.worktree, args.repo, branch, scope)
  const outcome = args.refreshOutcomes?.get(refreshIdentity)
  const reviewSnapshot = getReviewSnapshot(args, branch, outcome, scope)
  const fallbackDisplay = reviewSnapshot.gongfeng
    ? null
    : getWorktreeCardPrDisplay(
        reviewSnapshot.review,
        args.worktree.linkedPR,
        args.worktree.linkedGitLabMR ?? null,
        args.worktree.linkedBitbucketPR ?? null,
        args.worktree.linkedAzureDevOpsPR ?? null,
        args.worktree.linkedGiteaPR ?? null,
        { suppressedGitHubPR: args.worktree.suppressedGitHubPR ?? null }
      )
  const review = reviewSnapshot.review
  const gongfengCheckKey =
    review?.provider === 'gongfeng' && review.headSha && review.gongfeng
      ? JSON.stringify([
          refreshIdentity,
          review.gongfeng,
          review.headSha,
          args.settings?.localWindowsRuntimeDefault
        ])
      : undefined
  const observed =
    gongfengCheckKey && outcome?.kind !== 'loading'
      ? args.gongfengCheckOutcomes?.get(gongfengCheckKey)
      : undefined
  const status =
    (reviewSnapshot.error ? 'unavailable' : observed) ??
    classifyParentPrChecksRowStatus({
      isUnavailable: !args.repo || isFolderRepo(args.repo) || args.worktree.isBare || !branch,
      review,
      hasCacheEntry: reviewSnapshot.hasCacheEntry,
      outcome:
        reviewSnapshot.absent && outcome?.kind !== 'loading' ? { kind: 'no-review' } : outcome,
      hasFallbackReview: !reviewSnapshot.gongfeng && fallbackDisplay !== null
    })
  const cnbDetails = parentCnbChecksDetails(review, outcome)
  const checkDetails = cnbDetails?.checks ?? getParentGitHubCheckDetails(args, review, branch)
  const detailNames = getCheckDetailNames(checkDetails, status)

  return {
    id: JSON.stringify([
      args.worktree.hostId,
      args.worktree.runtimeOwnerEnvironmentId,
      args.worktree.id
    ]),
    refreshIdentity,
    worktree: args.worktree,
    repo: args.repo,
    branch,
    status,
    group: groupForRowStatus(status),
    checkTone:
      review?.provider === 'gongfeng' && !observed ? 'neutral' : getRowCheckTone(status, review),
    checksSummary: review?.checksSummary,
    title: review?.title ?? fallbackDisplay?.title ?? branch ?? args.worktree.displayName,
    reviewNumber:
      review?.number ??
      gongfengReviewNumber(args.worktree.linkedGongfengMR) ??
      fallbackDisplay?.number ??
      null,
    reviewLabel:
      !review && args.worktree.linkedGongfengMR != null
        ? `!${gongfengReviewNumber(args.worktree.linkedGongfengMR)}`
        : getReviewLabel(review, fallbackDisplay),
    reviewUrl: review?.url ?? fallbackDisplay?.url ?? null,
    reviewState: review?.state ?? fallbackDisplay?.state ?? null,
    reviewStatus: review?.status ?? fallbackDisplay?.status ?? null,
    provider:
      review?.provider ??
      (reviewSnapshot.gongfeng ? 'gongfeng' : fallbackDisplay?.provider) ??
      null,
    gongfengError: reviewSnapshot.error,
    gongfengReview: review?.provider === 'gongfeng' ? review : undefined,
    gongfengCheckKey,
    githubRepository: review?.provider === 'github' ? (review.githubRepository ?? null) : null,
    summary: getRowSummary(status, review, detailNames),
    detailNames,
    ...cnbDetails,
    checks: checkDetails,
    isRefreshing: outcome?.kind === 'loading',
    hasLinkedReview: hasLinkedReview(args.worktree, args.repo)
  }
}

function getReviewLabel(
  review: HostedReviewInfo | null | undefined,
  fallback: ReturnType<typeof getWorktreeCardPrDisplay>
): string | null {
  const provider = review?.provider ?? fallback?.provider
  const number = review?.number ?? fallback?.number
  if (provider === undefined || number === undefined) {
    return null
  }
  return provider === 'gitlab' || provider === 'gongfeng' ? `!${number}` : `#${number}`
}

function getBranchName(worktree: Worktree): string | null {
  const identity = getWorktreeGitIdentityDisplay(worktree)
  return identity?.kind === 'branch' ? identity.branchName : null
}
