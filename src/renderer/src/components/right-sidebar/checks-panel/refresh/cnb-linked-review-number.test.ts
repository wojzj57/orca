import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { WorkspaceLinkedItem, Worktree } from '../../../../../../shared/worktree/types'
import { cnbLinkedReviewNumber } from './cnb-linked-review-number'

const repo: Repo = {
  id: 'target',
  path: '/repos/target',
  displayName: 'Target',
  badgeColor: '#888888',
  addedAt: 1,
  gitRemoteIdentity: {
    canonicalKey: 'cnb.cool/team/repository',
    remoteName: 'origin',
    remoteUrl: 'git@cnb.cool:team/repository.git'
  }
}

const linkedWorkItem: WorkspaceLinkedItem = {
  provider: 'cnb',
  type: 'pr',
  number: 42,
  repoId: 'target',
  title: 'Fix review',
  url: 'https://cnb.cool/team/repository/-/pulls/42'
}

const worktree: Worktree = {
  id: 'target::/repos/target/feature',
  repoId: 'target',
  hostId: 'local',
  path: '/repos/target/feature',
  head: 'a'.repeat(40),
  branch: 'feature',
  isBare: false,
  isMainWorktree: false,
  displayName: 'Feature',
  comment: '',
  linkedIssue: null,
  linkedPR: null,
  linkedLinearIssue: null,
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  lastActivityAt: 1,
  linkedWorkItem,
  linkedTaskSourceContext: {
    kind: 'task-source',
    provider: 'cnb',
    projectId: 'project',
    hostId: 'local',
    repoId: 'target',
    providerIdentity: { provider: 'cnb', repositoryPath: 'team/repository' }
  }
}

describe('cnbLinkedReviewNumber', () => {
  it('uses the exact linked PR only in its owning repository and host', () => {
    expect(cnbLinkedReviewNumber(repo, worktree)).toBe(42)
    expect(cnbLinkedReviewNumber({ ...repo, id: 'other' }, worktree)).toBeNull()
    expect(
      cnbLinkedReviewNumber({ ...repo, executionHostId: 'runtime:other' }, worktree)
    ).toBeNull()
  })

  it('rejects a forged or mismatched PR URL before issuing a numbered lookup', () => {
    for (const url of [
      'https://cnb.cool.evil.test/team/repository/-/pulls/42',
      'https://cnb.cool/team/other/-/pulls/42',
      'https://cnb.cool/team/repository/-/pulls/43',
      'https://cnb.cool/team/repository/-/pulls/42?redirect=1'
    ]) {
      expect(
        cnbLinkedReviewNumber(repo, {
          ...worktree,
          linkedWorkItem: { ...linkedWorkItem, url }
        })
      ).toBeNull()
    }
  })
})
