import type { GongfengChecksIdentity } from '../../../../../../shared/gongfeng/gongfeng-contracts'
import type { CreatedReviewTarget } from '../../hosted-review/creation/created-review-foreground'
import type { HostedReviewProvider } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { RendererReviewEligibility } from '@/store/slices/hosted-review/gongfeng-form-owner'

// Key every state by repo/worktree/branch to discard late responses after navigation.
export type HostedReviewCreationState = {
  repoId: string
  worktreeId: string
  branch: string
  data: RendererReviewEligibility
}

export type HostedReviewCreationRequestState = {
  repoId: string
  worktreeId: string
  branch: string
  status: 'loading' | 'failed'
}

export type HostedReviewCreationProviderHint = {
  repoId: string | null
  worktreeId: string | null
  branch: string
  provider: HostedReviewProvider
}

export type CreatedHostedReview = {
  provider: HostedReviewProvider
  number: number
  gongfeng?: GongfengChecksIdentity
  url: string
}

export type HostedReviewCreatedContext = {
  existing?: boolean
  target: CreatedReviewTarget
  openChecks: boolean
  openAfterCreate?: boolean
}
