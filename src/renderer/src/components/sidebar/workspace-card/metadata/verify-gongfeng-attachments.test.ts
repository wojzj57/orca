import { expect, it } from 'vitest'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { restoredGongfengSelection } from '../../../../../../shared/workspace-attachments/gongfeng-review-attachment'
import { normalizeWorkspaceAttachmentUpdate } from '../../../../../../shared/workspace-attachments/workspace-attachments'
import { parseWorkspaceAttachmentInput } from '@/lib/workspace/references/worktree-attachment-editing'
import { verifyGongfengAttachments } from './verify-gongfeng-attachments'

it('only a verified choice upgrades a numeric MR link when projects share an iid', async () => {
  const repo: Repo = {
    id: 'fixture',
    path: '/fixture',
    displayName: 'Fixture',
    badgeColor: 'blue',
    addedAt: 1
  }
  const url = 'https://git.woa.com/example/source/merge_requests/7'
  const item = parseWorkspaceAttachmentInput(url, 'gongfeng-mr')
  if (!item) {
    throw new Error('Fixture URL should parse')
  }
  const old = { linkedGongfengMR: 7 }
  const review: HostedReviewInfo = {
    provider: 'gongfeng',
    number: 7,
    title: 'Example',
    url,
    status: 'neutral',
    updatedAt: '',
    mergeable: 'UNKNOWN',
    state: 'open',
    gongfeng: { iid: 7, projectId: 11, globalId: 91, sourceProjectId: 11, sourceBranch: 'feature' }
  }
  const verified = await verifyGongfengAttachments([], [item], repo, 'local', {
    repos: [repo],
    fetchHostedReviewForBranch: async () => review
  })
  expect(verified?.[0].gongfengReview).toEqual({
    iid: 7,
    projectId: 11,
    globalId: 91,
    projectPath: 'example/source'
  })
  const restored = JSON.parse(
    JSON.stringify(normalizeWorkspaceAttachmentUpdate(old, { linkedItems: verified ?? [] }))
  )
  expect(restoredGongfengSelection(restored)).toEqual(verified?.[0].gongfengReview)
  const replacement = {
    ...item,
    gongfengReview: { iid: 7, projectId: 21, globalId: 191, projectPath: 'example/source' }
  }
  const samePath = normalizeWorkspaceAttachmentUpdate(restored, {
    linkedItems: [replacement, ...(verified ?? [])]
  })
  expect(samePath.linkedItems).toHaveLength(2)
  expect(samePath.linkedGongfengMR).toEqual(verified?.[0].gongfengReview)
  const other = {
    ...item,
    url: 'https://git.woa.com/example/other/merge_requests/7',
    gongfengReview: undefined
  }
  expect(restoredGongfengSelection({ ...old, linkedItems: [item] })).toBe(7)
  expect(restoredGongfengSelection({ ...old, linkedItems: [item, other] })).toBe(7)
  expect(
    normalizeWorkspaceAttachmentUpdate(
      { ...old, linkedItems: [item, other] },
      { linkedItems: [other, item] }
    ).linkedGongfengMR
  ).toBe(7)
  expect(
    await verifyGongfengAttachments([], [item], repo, 'local', {
      repos: [repo],
      fetchHostedReviewForBranch: async () => ({ ...review, url: other.url })
    })
  ).toBeNull()
})
