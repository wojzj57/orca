import type { Repo } from '../../../../../../shared/repository/repo-types'
import { hostedReviewInfoFromGitHubPRInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-github'
import { isStaleMergedGitHubReviewForHead } from '@/store/slices/hosted-review/hosted-review-cache-state'
import { currentGongfengReviewEntry } from '@/store/slices/hosted-review/gongfeng-review-scope'
import { isGongfengChecksWorkspace } from '../../checks-panel/review-state/checks-panel-review'
import {
  canUseParentPrChecksGitHubPRCacheEntry,
  getParentPrChecksGitHubPRCacheEntry
} from './parent-pr-checks-github-pr-cache'
import { getHostedReviewCacheKey } from '@/store/slices/hosted-review/hosted-review-cache-identity'
import type {
  ParentPrChecksRow,
  BuildParentPrChecksRowsArgs,
  ParentPrChecksRefreshOutcome
} from './parent-pr-checks-row-types'
import {
  gongfengReviewNumber,
  matchesGongfengReviewLink
} from '../../../../../../shared/gongfeng/gongfeng-review-binding'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { isGitHubPRSuppressed } from '../../../../../../shared/worktree/hosted-review/github-pr-suppression'
import {
  getWorktreeCardPrDisplay,
  isCachedMergedBranchPRCurrentForWorktree
} from '@/components/sidebar/workspace-card/review/worktree-card-pr-display'
import type { ParentPrChecksCacheEntry } from './parent-pr-checks-row-types'
import type { linkedReviewHintKey } from '@/store/slices/hosted-review/hosted-review-cache-identity'
import type { Translate } from '@/i18n/use-translate'
import { cnbLinkedReviewNumber } from '../../checks-panel/refresh/cnb-linked-review-number'

type ParentPrChecksRowSourceArgs = Omit<BuildParentPrChecksRowsArgs, 'repos'>

export function matchesParentCnbReview(
  outcome: HostedReviewInfo,
  entry: ParentPrChecksCacheEntry<HostedReviewInfo> | undefined
): boolean {
  return (
    entry?.data?.provider === 'cnb' &&
    entry.data.url === outcome.url &&
    entry.data.headSha === outcome.headSha
  )
}

export function parentCnbChecksDetails(
  review: HostedReviewInfo | null | undefined,
  outcome?: ParentPrChecksRefreshOutcome
) {
  if (review?.provider !== 'cnb') {
    return undefined
  }
  const checks = outcome?.kind === 'found' && outcome.review === review ? outcome.checks : undefined
  return {
    checks,
    checksRead: checks !== undefined,
    ...(outcome?.kind === 'error' ? { checksError: String(outcome.error) } : {})
  }
}

export function canUseParentPrChecksHostedReviewCacheEntry(
  worktree: Worktree,
  review: HostedReviewInfo,
  entry: ParentPrChecksCacheEntry<HostedReviewInfo>,
  t?: Translate,
  repo?: Repo | null
): boolean {
  if (review.provider === 'github' && isGitHubPRSuppressed(worktree, review.number)) {
    return false
  }
  // Why: only GitHub proves merged-head containment; other providers follow the child card's rule.
  if (
    review.provider === 'github' &&
    review.state === 'merged' &&
    !isCachedMergedBranchPRCurrentForWorktree(review, worktree)
  ) {
    return false
  }
  const linkedReviewNumber = getLinkedReviewNumberForProvider(worktree, review.provider, repo)
  if (hasLinkedReview(worktree, repo)) {
    return review.provider === 'gongfeng'
      ? matchesGongfengReviewLink(worktree.linkedGongfengMR, review)
      : linkedReviewNumber === review.number
  }
  if ((entry.linkedReviewHintKey ?? '') !== '') {
    return false
  }
  if (review.provider === 'gongfeng') {
    return true
  }
  const display = getWorktreeCardPrDisplay(
    review,
    worktree.linkedPR,
    worktree.linkedGitLabMR ?? null,
    worktree.linkedBitbucketPR ?? null,
    worktree.linkedAzureDevOpsPR ?? null,
    worktree.linkedGiteaPR ?? null,
    {
      reviewHintKey: entry.linkedReviewHintKey,
      suppressedGitHubPR: worktree.suppressedGitHubPR ?? null
    },
    t
  )
  return display?.provider === review.provider && display.number === review.number
}

function getLinkedReviewNumberForProvider(
  worktree: Worktree,
  provider: HostedReviewInfo['provider'],
  repo?: Repo | null
): number | null {
  switch (provider) {
    case 'github':
      return worktree.linkedPR
    case 'gongfeng':
      return gongfengReviewNumber(worktree.linkedGongfengMR)
    case 'gitlab':
      return worktree.linkedGitLabMR ?? null
    case 'bitbucket':
      return worktree.linkedBitbucketPR ?? null
    case 'azure-devops':
      return worktree.linkedAzureDevOpsPR ?? null
    case 'gitea':
      return worktree.linkedGiteaPR ?? null
    case 'cnb':
      return repo ? cnbLinkedReviewNumber(repo, worktree) : null
    case 'unsupported':
      return null
  }
}

export function getLinkedReviewHints(
  worktree: Worktree,
  repo: Repo | null
): Parameters<typeof linkedReviewHintKey>[0] {
  return {
    linkedGitHubPR: worktree.linkedPR ?? null,
    linkedGongfengMR: worktree.linkedGongfengMR ?? null,
    linkedGitLabMR: worktree.linkedGitLabMR ?? null,
    linkedBitbucketPR: worktree.linkedBitbucketPR ?? null,
    linkedAzureDevOpsPR: worktree.linkedAzureDevOpsPR ?? null,
    linkedGiteaPR: worktree.linkedGiteaPR ?? null,
    linkedCnbPR: repo ? cnbLinkedReviewNumber(repo, worktree) : null
  }
}

export function hasLinkedReview(worktree: Worktree, repo?: Repo | null): boolean {
  return (
    worktree.linkedPR != null ||
    worktree.linkedGongfengMR != null ||
    worktree.linkedGitLabMR != null ||
    worktree.linkedBitbucketPR != null ||
    worktree.linkedAzureDevOpsPR != null ||
    worktree.linkedGiteaPR != null ||
    (repo != null && cnbLinkedReviewNumber(repo, worktree) !== null)
  )
}

export function getReviewSnapshot(
  args: ParentPrChecksRowSourceArgs & { worktree: Worktree; repo: Repo | null },
  branch: string | null,
  outcome: ParentPrChecksRefreshOutcome | undefined,
  scope: string | null | undefined
): {
  review: HostedReviewInfo | null | undefined
  hasCacheEntry: boolean
  gongfeng?: boolean
  absent?: boolean
  error?: ParentPrChecksRow['gongfengError']
} {
  if (!args.repo || !branch) {
    return { review: undefined, hasCacheEntry: false }
  }
  const scopedArgs = { ...args, repo: args.repo }
  const hostedReviewEntry = args.hostedReviewCache[getHostedReviewKey(scopedArgs, branch)]
  const gongfeng =
    isGongfengChecksWorkspace(args.repo, args.worktree) ||
    hostedReviewEntry?.data?.provider === 'gongfeng' ||
    (outcome?.kind === 'found' && outcome.review.provider === 'gongfeng') ||
    hostedReviewEntry?.gongfengError
  if (gongfeng) {
    const currentEntry = currentGongfengReviewEntry(hostedReviewEntry, scope, args.worktree.head)
    const candidate = currentEntry?.data
    const review =
      currentEntry &&
      candidate?.provider === 'gongfeng' &&
      canUseParentPrChecksHostedReviewCacheEntry(
        args.worktree,
        candidate,
        currentEntry,
        undefined,
        args.repo
      )
        ? candidate
        : null
    return {
      review,
      hasCacheEntry: !!currentEntry,
      absent: currentEntry?.providerConfirmedAbsent && !hasLinkedReview(args.worktree, args.repo),
      gongfeng: true,
      error: scope === null ? 'disconnected' : currentEntry?.gongfengError
    }
  }
  if (
    outcome?.kind === 'found' &&
    (outcome.review.provider !== 'cnb' ||
      matchesParentCnbReview(outcome.review, hostedReviewEntry)) &&
    !isStaleMergedGitHubReviewForHead({ data: outcome.review }, args.worktree.head) &&
    (outcome.review.provider !== 'github' ||
      !isGitHubPRSuppressed(args.worktree, outcome.review.number))
  ) {
    return { review: outcome.review, hasCacheEntry: true }
  }
  if (
    hostedReviewEntry?.data &&
    canUseParentPrChecksHostedReviewCacheEntry(
      args.worktree,
      hostedReviewEntry.data,
      hostedReviewEntry,
      undefined,
      args.repo
    )
  ) {
    return { review: hostedReviewEntry.data, hasCacheEntry: true }
  }
  const prEntry = getParentPrChecksGitHubPRCacheEntry({
    prCache: args.prCache,
    repo: args.repo,
    branch,
    settings: args.settings
  })
  if (canUseParentPrChecksGitHubPRCacheEntry(args.worktree, prEntry, hostedReviewEntry)) {
    return {
      review: hostedReviewInfoFromGitHubPRInfo(prEntry.data),
      hasCacheEntry: true
    }
  }
  return {
    review: hostedReviewEntry?.data === null ? null : undefined,
    hasCacheEntry: hostedReviewEntry !== undefined
  }
}

function getHostedReviewKey(
  args: ParentPrChecksRowSourceArgs & { repo: Repo },
  branch: string
): string {
  return getHostedReviewCacheKey(
    args.repo.path,
    branch,
    args.settings,
    args.repo.id,
    args.repo.connectionId,
    args.repo.executionHostId,
    true
  )
}
