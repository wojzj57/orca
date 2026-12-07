import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { deriveGitRemoteIdentity } from '../../../../../shared/git/remotes/git-remote-identity'
import type { HostedReviewInfo } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'

const repoPath = '/checkout'
const head = 'a'.repeat(40)
const oldReview: HostedReviewInfo = {
  provider: 'gongfeng',
  number: 7,
  title: 'Private original title',
  url: 'https://git.woa.com/team/original/merge_requests/7',
  updatedAt: '',
  state: 'open',
  status: 'neutral',
  mergeable: 'UNKNOWN',
  headSha: head,
  gongfeng: { projectId: 11, globalId: 107, iid: 7, sourceProjectId: 11, sourceBranch: 'feature' }
}
function catalog(project: string) {
  return {
    id: 'same',
    path: repoPath,
    displayName: 'Same',
    addedAt: 1,
    badgeColor: '',
    gitRemoteIdentity: deriveGitRemoteIdentity(
      `origin https://git.woa.com/team/${project}.git (fetch)\nupstream https://gitlab.example/team/upstream.git (fetch)`
    )
  }
}

afterEach(() => vi.unstubAllGlobals())

it('withdraws a cached MR and rejects its outstanding read after only the mixed-repository origin changes', async () => {
  const deferred = Promise.withResolvers<{ review: HostedReviewInfo; readOutcome: 'provider' }>()
  const started = Promise.withResolvers<void>()
  const original = { review: oldReview, readOutcome: 'provider' as const }
  const sameNumberOnNewProject = {
    ...oldReview,
    title: 'Different MR',
    url: 'https://git.woa.com/team/replacement/merge_requests/7',
    gongfeng: { ...oldReview.gongfeng!, projectId: 22, globalId: 207, sourceProjectId: 22 }
  }
  const read = vi
    .fn()
    .mockResolvedValueOnce(original)
    .mockImplementationOnce(() => {
      started.resolve()
      return deferred.promise
    })
    .mockResolvedValue({ review: sameNumberOnNewProject, readOutcome: 'provider' })
  vi.stubGlobal('window', { api: { hostedReview: { forBranch: read } } })
  useAppStore.setState({ repos: [catalog('original')], hostedReviewCache: {}, prCache: {} })
  const fetch = useAppStore.getState().fetchHostedReviewForBranch
  const options = {
    repoId: 'same',
    repoOwnerExecutionHostId: 'local',
    currentHeadOid: head,
    linkedGongfengMR: { iid: 7, projectPath: 'team/original', projectId: 11, globalId: 107 }
  }
  expect((await fetch(repoPath, 'feature', options))?.title).toBe('Private original title')
  const late = fetch(repoPath, 'feature', { ...options, force: true })
  await started.promise
  useAppStore.setState({ repos: [catalog('replacement')] })
  expect(await fetch(repoPath, 'feature', options)).toBeNull()
  deferred.resolve(original)
  expect(await late).toBeNull()
  expect(Object.values(useAppStore.getState().hostedReviewCache)).toMatchObject([
    { data: null, gongfengError: 'identity-mismatch' }
  ])
  expect((await fetch(repoPath, 'feature', { ...options, linkedGongfengMR: null }))?.title).toBe(
    'Different MR'
  )
})
