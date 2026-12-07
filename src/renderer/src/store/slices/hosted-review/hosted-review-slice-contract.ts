import type {
  CreateHostedReviewResult,
  CreateStackedHostedReviewResult,
  HostedReviewCreationEligibilityArgs,
  HostedReviewInfo
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { LinkedReviewHints } from './hosted-review-cache-identity'
import type { RendererReviewEligibility } from './gongfeng-form-owner'
import type {
  CreateHostedReviewStoreInput,
  CreateStackedHostedReviewStoreInput,
  HostedReviewCacheEntry,
  HostedReviewFetchOptions
} from './hosted-review-cache-state'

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
    options?: HostedReviewFetchOptions & LinkedReviewHints
  ) => Promise<HostedReviewInfo | null>
}
