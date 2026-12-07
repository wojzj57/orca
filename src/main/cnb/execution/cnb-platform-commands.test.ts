import { describe, expect, it } from 'vitest'
import { decodeCnbEnvelope } from './cnb-command-runtime'
import { decodeCnbPlatformData } from './cnb-platform-read-data'
import type { CnbRepository } from '../../../shared/cnb/identity/cnb-repository'

const repository: CnbRepository = { host: 'cnb.cool', path: 'org/team/repo' }

describe('decodeCnbPlatformData', () => {
  it('rejects a detail whose data.path names a different repository', () => {
    const result = decodeCnbPlatformData(
      { operation: 'get-pull', repository, number: '12' },
      { path: 'org/other/repo', number: 12, title: 'Wrong repo' }
    )
    expect(result).toBeNull()
  })

  it('rejects a detail whose data.number differs from the requested number', () => {
    const result = decodeCnbPlatformData(
      { operation: 'get-issue', repository, number: '12' },
      { path: repository.path, number: 99, title: 'Wrong item' }
    )
    expect(result).toBeNull()
  })

  it('uses the pagination alongside a raw CLI list', () => {
    const envelope = decodeCnbEnvelope(
      JSON.stringify({
        status: 200,
        total: 6,
        page: 2,
        pageSize: 2,
        data: [
          { number: 4, title: 'First', head: { repo: { path: 'alice/team/repo' } } },
          { number: 3, title: 'Second' }
        ]
      })
    )
    expect(envelope).not.toBe('format_error')
    if (envelope === 'format_error') {
      throw new Error(envelope)
    }
    expect(
      decodeCnbPlatformData(
        { operation: 'list-pulls', repository, page: 2, pageSize: 2 },
        envelope.data
      )
    ).toMatchObject({
      items: [
        { number: '4', sourceRepository: { host: 'cnb.cool', path: 'alice/team/repo' } },
        { number: '3' }
      ],
      total: 6,
      hasMore: true
    })
  })

  it('recognizes a merged pull in closed-state responses', () => {
    const result = decodeCnbPlatformData(
      { operation: 'get-pull', repository, number: '12' },
      {
        number: 12,
        title: 'Merged pull',
        state: 'closed',
        is_merged: true,
        head: { ref: 'refs/heads/feat/template-layout' },
        base: { ref: 'refs/heads/main' }
      }
    )
    expect(result).toMatchObject({
      number: '12',
      state: 'merged',
      sourceBranch: 'feat/template-layout',
      targetBranch: 'main'
    })
  })

  it('retains task fields from the CNB pull detail response', () => {
    const result = decodeCnbPlatformData(
      { operation: 'get-pull', repository, number: '12' },
      {
        number: 12,
        title: 'Review this change',
        state: 'open',
        is_wip: true,
        mergeable_state: 'not_mergeable',
        blocked_on: 'review pending',
        author: { username: 'creator' },
        reviewers: [{ username: 'reviewer', nickname: 'Reviewer' }],
        head: { ref: 'feature', sha: 'a'.repeat(40), repo: { path: 'team/fork' } },
        base: { ref: 'main' }
      }
    )
    expect(result).toMatchObject({
      number: '12',
      state: 'draft',
      sourceRepository: { host: 'cnb.cool', path: 'team/fork' },
      reviewers: [{ id: 'reviewer', login: 'reviewer', name: 'Reviewer' }],
      mergeableState: 'not_mergeable',
      blockedOn: 'review pending'
    })
  })

  it('keeps checks associated with the aggregate SHA in the CLI status response', () => {
    const result = decodeCnbPlatformData(
      { operation: 'list-pull-commit-statuses', repository, number: '12' },
      {
        state: 'pending',
        sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        statuses: [
          {
            context: 'build',
            state: 'success',
            description: 'Build finished',
            target_url: 'https://cnb.cool/org/team/repo/-/build/123'
          },
          { context: 'lint', state: 'pending' }
        ]
      }
    )
    expect(result).toEqual([
      {
        name: 'build',
        state: 'success',
        description: 'Build finished',
        url: 'https://cnb.cool/org/team/repo/-/build/123',
        sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
      },
      { name: 'lint', state: 'pending', sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }
    ])
  })

  it('drops a list item whose path belongs to another repository', () => {
    const result = decodeCnbPlatformData(
      { operation: 'list-issues', repository },
      {
        items: [
          { path: repository.path, number: 1, title: 'Ours', state: 'open' },
          { path: 'org/other/repo', number: 2, title: 'Theirs', state: 'open' }
        ]
      }
    )
    expect(result).toEqual({
      items: [
        {
          number: '1',
          title: 'Ours',
          state: 'open',
          url: 'https://cnb.cool/org/team/repo/-/issues/1'
        }
      ],
      hasMore: false
    })
  })
})
