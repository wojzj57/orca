import { WorktreeResolveForgeReviewBase } from '../../../../../shared/rpc-contract/workspaces/worktree-params'
import { defineMethod } from '../../core'

export const WORKTREE_FORGE_REVIEW_BASE_METHOD = defineMethod({
  name: 'worktree.resolveForgeReviewBase',
  permission: 'workspace',
  share: 'not-shared',
  params: WorktreeResolveForgeReviewBase,
  handler: async (params, { runtime }) =>
    runtime.resolveManagedForgeReviewBase({
      repoSelector: params.repo,
      provider: params.provider,
      reviewNumber: params.reviewNumber,
      sourceBranch: params.sourceBranch,
      sourceCloneUrl: params.sourceCloneUrl,
      sourceSha: params.sourceSha,
      targetBranch: params.targetBranch,
      wakeWslDistro: params.wakeWslDistro
    })
})
