import { expect, it } from 'vitest'
import { gongfengCheck, gongfengMr } from './gongfeng-response'

it('binds web IIDs to the target project and check links to the requested commit', () => {
  const project = { id: 12, path: 'group/sub/project', defaultBranch: 'main' }
  const mr = {
    id: 9024,
    iid: 2,
    title: 'A change',
    state: 'opened',
    source_project_id: 10,
    target_project_id: 12,
    source_branch: 'feature',
    target_branch: 'main'
  }
  expect(gongfengMr(mr, project)).toEqual({
    kind: 'mr',
    id: 9024,
    iid: 2,
    projectId: 12,
    title: 'A change',
    state: 'opened',
    sourceProjectId: 10,
    targetProjectId: 12,
    sourceBranch: 'feature',
    targetBranch: 'main',
    url: 'https://git.woa.com/group/sub/project/merge_requests/2'
  })
  expect(() => gongfengMr({ ...mr, target_project_id: 13 }, project)).toThrow('identity-mismatch')
  const sha = 'a'.repeat(40)
  const check = {
    name: 'build',
    sha,
    status: 'failed',
    target_url: 'https://user@ci.example/job/1'
  }
  expect(gongfengCheck(check, sha)).toEqual({
    name: 'build',
    status: 'failed',
    description: null,
    url: null
  })
  expect(() => gongfengCheck(check, 'b'.repeat(40))).toThrow('identity-mismatch')
})

it('preserves distinct status IDs for repeated checks and accepts older rows without IDs', () => {
  const head = 'a'.repeat(40)
  const check = { name: 'build', sha: head, status: 'pending' }
  expect([91, 92, undefined, -1].map((id) => gongfengCheck({ ...check, id }, head).id)).toEqual([
    91,
    92,
    undefined,
    undefined
  ])
})

it('accepts context-only CLI status rows without claiming a result', () => {
  const head = 'a'.repeat(40)
  expect(
    gongfengCheck({ id: 17, context: 'ci', target_url: 'https://example.com/job' }, head)
  ).toEqual({
    id: 17,
    name: 'ci',
    status: 'unknown',
    description: null,
    url: 'https://example.com/job'
  })
})
