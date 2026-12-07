import type { HostedReviewStartPoint } from '../worktree/types'
import type { ForgeTaskProvider } from './forge-task'

export type ForgeReviewBaseArgs = {
  provider: ForgeTaskProvider
  reviewNumber: string
  sourceBranch: string
  sourceCloneUrl: string
  sourceSha: string
  targetBranch?: string
}

export type ForgeReviewStartPoint = HostedReviewStartPoint & {
  headSha: string
  branchNameOverride: string
}

export type ForgeReviewBaseResult = ForgeReviewStartPoint | { error: string }
