import { afterEach, expect, it, vi } from 'vitest'
import * as runtimeRpc from '@/runtime/rpc/calls/runtime-rpc-call'
import { createTestStore } from '../../testing/app-store-test-fixture'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { HostedReviewForBranchOutcome } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function cnbRepository(project: string): Repo {
  return {
    id: 'repo',
    path: '/repos/devtool',
    displayName: 'devtool',
    badgeColor: 'blue',
    addedAt: 0,
    gitRemoteIdentity: {
      canonicalKey: `cnb.cool/team/${project}`,
      remoteName: 'origin',
      remoteUrl: `https://cnb.cool/team/${project}.git`
    }
  }
}

function review(title: string): HostedReviewForBranchOutcome {
  return {
    review: {
      provider: 'cnb',
      number: 7,
      title,
      state: 'open',
      url: 'https://cnb.cool/team/devtool/-/pull/7',
      status: 'pending',
      updatedAt: '',
      mergeable: 'UNKNOWN'
    },
    readOutcome: 'provider'
  }
}

it('withdraws private CNB review data across scope changes and failed live reads', async () => {
  const store = createTestStore()
  const repo = cnbRepository('devtool')
  store.setState({ repos: [repo] })
  let read = async () => review('private review')
  vi.stubGlobal('window', { api: { hostedReview: { forBranch: () => read() } } })
  const fetchReview = () => store.getState().fetchHostedReviewForBranch(repo.path, 'feature')

  await expect(fetchReview()).resolves.toMatchObject({ title: 'private review' })
  const previousRequest = Promise.withResolvers<HostedReviewForBranchOutcome>()
  read = () => previousRequest.promise
  const pending = store.getState().fetchHostedReviewForBranch(repo.path, 'feature', { force: true })
  await Promise.resolve()
  store.setState({ repos: [cnbRepository('different-project')] })
  expect(store.getState().hostedReviewCache).toEqual({})

  read = async () => {
    throw new Error('cnb_forbidden')
  }
  await expect(fetchReview()).resolves.toBeNull()
  store.setState({ repos: [repo] })
  previousRequest.resolve(review('late private review'))
  await expect(pending).resolves.toBeNull()
  expect(store.getState().hostedReviewCache).toEqual({})

  read = async () => review('previously authorized review')
  await expect(fetchReview()).resolves.toMatchObject({ title: 'previously authorized review' })
  read = async () => {
    throw new Error('cnb_login_required')
  }
  await expect(fetchReview()).resolves.toBeNull()
  expect(store.getState().hostedReviewCache).toEqual({})
})

it('queues new foreground reads until their predecessor settles and skips redundant polls', async () => {
  const store = createTestStore()
  const repo = cnbRepository('devtool')
  store.setState({ repos: [repo] })
  const active = Promise.withResolvers<HostedReviewForBranchOutcome>()
  const read = vi
    .fn()
    .mockReturnValueOnce(active.promise)
    .mockResolvedValue(review('current review'))
  vi.stubGlobal('window', { api: { hostedReview: { forBranch: read } } })
  const fetchReview = store.getState().fetchHostedReviewForBranch
  const first = fetchReview(repo.path, 'feature', { userRefresh: true })
  const second = fetchReview(repo.path, 'feature', { userRefresh: true })
  const cancellation = new AbortController()
  const cancelled = fetchReview(repo.path, 'feature', {
    userRefresh: true,
    signal: cancellation.signal
  })
  cancellation.abort()
  const cancelledResult = expect(cancelled).rejects.toHaveProperty('name', 'AbortError')
  const poll = fetchReview(repo.path, 'feature')
  await expect(poll).resolves.toBeNull()
  expect(read).toHaveBeenCalledTimes(1)
  active.resolve(review('earlier review'))
  await expect(first).resolves.toMatchObject({ title: 'earlier review' })
  await expect(second).resolves.toMatchObject({ title: 'current review' })
  await cancelledResult
  expect(read).toHaveBeenCalledTimes(2)
})

it('publishes a pairing change with the old CNB review already removed', async () => {
  const store = createTestStore()
  const repo: Repo = { ...cnbRepository('devtool'), executionHostId: 'runtime:paired' }
  const hostStatus = (connectionGeneration: number) =>
    new Map([['paired', { status: null, connectionGeneration, checkedAt: 0 }]])
  store.setState({ repos: [repo], runtimeStatusByEnvironmentId: hostStatus(1) })
  vi.spyOn(runtimeRpc, 'callRuntimeRpc').mockResolvedValueOnce(review('prior pairing'))
  await store.getState().fetchHostedReviewForBranch(repo.path, 'feature', { repoId: repo.id })
  expect(Object.values(store.getState().hostedReviewCache)).toMatchObject([
    { data: { title: 'prior pairing' } }
  ])

  const observed: unknown[] = []
  const unsubscribe = store.subscribe((state) => observed.push(state.hostedReviewCache))
  store.setState({ runtimeStatusByEnvironmentId: hostStatus(2) })
  unsubscribe()
  expect(observed).toEqual([{}])
})
