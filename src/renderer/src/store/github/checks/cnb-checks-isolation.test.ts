import { afterEach, expect, it, vi } from 'vitest'
import type { Repo } from '#shared/repository/repo-types'
import type { RuntimeRpcResponse } from '#shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { AppState } from '../../types'
import { prChecksCacheSuffix, sourceScopedRepoCacheKey } from '../cache/cache-identity'
import { createCheckActions } from './check-actions'

afterEach(() => vi.unstubAllGlobals())

it('reads CNB checks anew and exposes no prior checks when the current sign-in fails', async () => {
  const repo: Repo = {
    id: 'devtool',
    path: 'C:/repos/devtool',
    displayName: 'devtool',
    addedAt: 0,
    badgeColor: 'blue',
    gitRemoteIdentity: {
      canonicalKey: 'cnb.cool/team/devtool',
      remoteName: 'origin',
      remoteUrl: 'https://cnb.cool/team/devtool.git'
    }
  }
  const head = '1111111111111111111111111111111111111111'
  const cacheKey = sourceScopedRepoCacheKey({
    repoPath: repo.path,
    repoId: repo.id,
    suffix: prChecksCacheSuffix(7, undefined, head),
    settings: null,
    connectionId: null,
    executionHostId: 'local',
    sourceContext: null,
    hasRepoOwner: true
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: supplies the state fields read by this action.
  const state = {
    repos: [repo],
    projects: [],
    settings: null,
    prCache: {},
    runtimeStatusByEnvironmentId: new Map(),
    checksCache: {
      [cacheKey]: {
        fetchedAt: 1_700_000_000_000,
        headSha: head,
        data: [
          {
            name: 'private check from the prior session',
            status: 'completed',
            conclusion: 'success',
            url: null
          }
        ]
      }
    }
  } as unknown as AppState
  let answer: RuntimeRpcResponse<unknown> | Promise<RuntimeRpcResponse<unknown>> = {
    id: 'checks',
    ok: true,
    _meta: { runtimeId: 'desktop' },
    result: [{ name: 'current-session build', state: 'success' }]
  }
  vi.stubGlobal('window', {
    api: {
      runtime: {
        subscribe: async (
          _request: unknown,
          finish: (response: RuntimeRpcResponse<unknown>) => void
        ) => {
          finish(await answer)
          return { unsubscribe() {} }
        }
      }
    }
  })
  const { fetchPRChecks } = createCheckActions(
    () => {
      throw new Error('CNB checks entered shared store state')
    },
    () => state
  )
  const read = () => fetchPRChecks(repo.path, 7, undefined, head)
  await expect(read()).resolves.toMatchObject([{ name: 'current-session build' }])

  answer = { id: 'checks', ok: false, error: { code: 'cnb_forbidden', message: 'cnb_forbidden' } }
  await expect(read()).resolves.toEqual([])

  const oldRead = Promise.withResolvers<RuntimeRpcResponse<unknown>>()
  answer = oldRead.promise
  const pending = fetchPRChecks(repo.path, 7, undefined, head, undefined, { throwOnError: true })
  state.repos = [
    {
      ...repo,
      gitRemoteIdentity: {
        canonicalKey: 'cnb.cool/team/other',
        remoteName: 'origin',
        remoteUrl: 'https://cnb.cool/team/other.git'
      }
    }
  ]
  oldRead.resolve({
    id: 'checks',
    ok: true,
    _meta: { runtimeId: 'desktop' },
    result: [{ name: 'late check from prior repository', state: 'success' }]
  })
  await expect(pending).rejects.toHaveProperty('name', 'AbortError')
})
