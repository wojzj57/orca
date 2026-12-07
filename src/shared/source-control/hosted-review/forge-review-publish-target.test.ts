import { describe, expect, it } from 'vitest'
import type { WorkspaceAttachmentMetadata } from '../../workspace-attachments/workspace-attachment-legacy'
import type { GitPushTarget } from '../../worktree/types'
import { resolveForgeReviewPublishTarget } from './forge-review-publish-target'

const cnbReview: WorkspaceAttachmentMetadata = {
  linkedItems: [{ provider: 'cnb', type: 'pr', number: 7 }]
}
const gongfengReview: WorkspaceAttachmentMetadata = { linkedGongfengMR: 7 }
const cnbTarget: GitPushTarget = {
  remoteName: 'pr-head',
  branchName: 'feature',
  remoteUrl: 'https://cnb.cool/contributor/project.git'
}
const gongfengTarget: GitPushTarget = {
  remoteName: 'pr-head',
  branchName: 'feature',
  remoteUrl: 'https://git.woa.com/contributor/project.git'
}

describe('Forge review publish target', () => {
  it.each([cnbReview, gongfengReview])(
    'blocks a linked review without a proven source destination',
    (review) => {
      expect(() => resolveForgeReviewPublishTarget(review, undefined)).toThrow(
        'Review source push target is unavailable'
      )
      expect(() =>
        resolveForgeReviewPublishTarget(review, { remoteName: 'origin', branchName: 'feature' })
      ).toThrow('Review source push target is unavailable')
    }
  )

  it('uses persisted CNB and Gongfeng targets even when a caller supplies origin', () => {
    expect(
      resolveForgeReviewPublishTarget(
        { ...cnbReview, pushTarget: cnbTarget },
        {
          remoteName: 'origin',
          branchName: 'feature'
        }
      )
    ).toEqual(cnbTarget)
    expect(
      resolveForgeReviewPublishTarget({ ...gongfengReview, pushTarget: gongfengTarget }, undefined)
    ).toEqual(gongfengTarget)
  })

  it('rejects a persisted target on a different provider host', () => {
    expect(() =>
      resolveForgeReviewPublishTarget({ ...cnbReview, pushTarget: gongfengTarget }, undefined)
    ).toThrow('Review source push target is unavailable')
  })

  it('keeps unrelated workspaces on their existing push path', () => {
    const requested: GitPushTarget = { remoteName: 'origin', branchName: 'feature' }
    expect(resolveForgeReviewPublishTarget({ linkedPR: 7 }, requested)).toEqual(requested)
    expect(resolveForgeReviewPublishTarget(undefined, requested)).toEqual(requested)
  })
})
