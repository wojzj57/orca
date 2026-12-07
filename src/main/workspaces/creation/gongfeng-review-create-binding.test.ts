import { describe, expect, it } from 'vitest'
import { WorktreeCreate } from '../../../shared/rpc-contract/workspaces/worktree-create-params'
import { assertGongfengReviewCreateBinding } from './gongfeng-review-create-binding'

const repo = {
  id: 'repo-1',
  gitRemoteIdentity: {
    remoteName: 'origin',
    remoteUrl: 'https://git.woa.com/team/nested/repo.git',
    canonicalKey: 'git.woa.com/team/nested/repo'
  }
}
const linkedWorkItem = {
  provider: 'gongfeng' as const,
  type: 'mr' as const,
  number: 25,
  title: 'Review',
  url: 'https://git.woa.com/team/nested/repo/merge_requests/25',
  repoId: repo.id
}
const binding = { iid: 25, projectPath: 'team/nested/repo', projectId: 10, globalId: 31 }

describe('Gongfeng review create binding', () => {
  it('accepts a bound review only for its registered project and item', () => {
    expect(() => assertGongfengReviewCreateBinding(repo, binding, linkedWorkItem)).not.toThrow()
    expect(() =>
      assertGongfengReviewCreateBinding(
        {
          ...repo,
          gitRemoteIdentity: {
            ...repo.gitRemoteIdentity,
            remoteUrl: 'https://git.woa.com/other/repo.git'
          }
        },
        binding,
        linkedWorkItem
      )
    ).toThrow('does not belong')
    expect(() =>
      assertGongfengReviewCreateBinding(repo, { ...binding, iid: 26 }, linkedWorkItem)
    ).toThrow('does not belong')
    expect(() =>
      assertGongfengReviewCreateBinding(repo, binding, {
        ...linkedWorkItem,
        url: 'https://git.woa.com/team/nested/repo/merge_requests/26'
      })
    ).toThrow('does not belong')
  })

  it('retains a full binding through the paired create wire schema', () => {
    const parsed = WorktreeCreate.parse({
      repo: repo.id,
      name: 'review-25',
      linkedGongfengMR: binding,
      linkedWorkItem
    })
    expect(parsed.linkedGongfengMR).toEqual(binding)
    expect(
      WorktreeCreate.safeParse({
        repo: repo.id,
        name: 'review-25',
        linkedGongfengMR: { iid: 25, projectPath: 'team/nested/repo' }
      }).success
    ).toBe(false)
  })
})
