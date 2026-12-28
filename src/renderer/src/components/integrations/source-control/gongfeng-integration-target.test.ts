// @vitest-environment happy-dom

import { expect, it } from 'vitest'
import { createTestStore } from '@/store/testing/app-store-test-fixture'
import { TEST_REPO } from '@/store/repos/repo.test-fixture'
import { selectGongfengTarget } from './gongfeng-integration-target'

it('never substitutes the active local account for an ambiguous or mismatched host', () => {
  const store = createTestStore()
  store.setState({
    activeRepoId: 'current',
    activeWorkspaceExecutionHostId: 'local',
    repos: [
      { ...TEST_REPO, id: 'current' },
      { ...TEST_REPO, id: 'other', path: '/remote', executionHostId: 'runtime:other' },
      { ...TEST_REPO, id: 'duplicate', path: '/one' },
      { ...TEST_REPO, id: 'duplicate', path: '/two' },
      { ...TEST_REPO, id: 'guest', path: '//wsl.localhost/Ubuntu/p' }
    ]
  })
  const state = store.getState()
  const other = { hostId: 'runtime:other', repoId: 'other', repoPath: '/remote' } as const
  expect(selectGongfengTarget(state, other, undefined)).toMatchObject({
    kind: 'project',
    hostId: 'runtime:other',
    repo: { id: 'other', path: '/remote' }
  })
  expect(
    selectGongfengTarget(state, undefined, { kind: 'environment', environmentId: 'other' })
  ).toEqual({ kind: 'resolved', hostId: 'runtime:other', scopeKind: 'native' })
  for (const visit of [
    { hostId: 'runtime:other' },
    { ...other, hostId: 'local', scope: { kind: 'native' } },
    { hostId: 'local', repoId: 'duplicate', repoPath: '/one' },
    {
      hostId: 'local',
      repoId: 'guest',
      repoPath: '//wsl.localhost/Ubuntu/p',
      scope: { kind: 'wsl', distro: 'Debian' }
    }
  ] as const) {
    expect(selectGongfengTarget(state, visit, undefined).kind).toBe('unavailable')
  }
})
