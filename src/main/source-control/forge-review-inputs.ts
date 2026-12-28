import type { StoredGongfengReview } from '#shared/gongfeng/gongfeng-review-binding'
import type { ForgeProviderRepositoryContext } from './forge-provider'

/** Shared by the Fork providers that accept the private upstream input signature. */
export type ForgeReviewForBranchInput = ForgeProviderRepositoryContext & {
  branch: string
  creationBaseBranch?: string
  linkedGongfengMR?: StoredGongfengReview | null
  linkedReviewNumber?: number | null
  fallbackReviewNumber?: number | null
  // The inspected checkout HEAD scopes implicit merged-review visibility.
  currentHeadOid?: string | null
  userRefresh?: boolean
  /** The selected workspace's own lookup, not one of many background cards. */
  active?: boolean
}

export type ForgeReviewByNumberInput = ForgeProviderRepositoryContext & {
  number: number
}
