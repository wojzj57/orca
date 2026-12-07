import { expect, it, vi } from 'vitest'
import type { HostedReviewInfo } from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { readHostedReviewForBranch } from './hosted-review'

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn<() => Promise<HostedReviewInfo | null>>() }))

vi.mock('./cnb-forge-provider', () => ({
  cnbForgeProvider: {
    id: 'cnb',
    getReviewForBranch: lookup
  }
}))

it('reads CNB with the current CLI session after a cached or unfinished successful read', async () => {
  const privateReview: HostedReviewInfo = {
    provider: 'cnb',
    number: 7,
    title: 'Private pull request',
    state: 'open',
    url: 'https://cnb.cool/team/repo/-/pull/7',
    status: 'pending',
    updatedAt: '',
    mergeable: 'UNKNOWN'
  }
  const read = () =>
    readHostedReviewForBranch({
      repoPath: '/repo',
      branch: 'feature',
      executionHostId: 'local',
      gitRemoteIdentity: {
        canonicalKey: 'cnb.cool/team/repo',
        remoteUrl: 'https://cnb.cool/team/repo.git',
        remoteName: 'origin'
      }
    })

  lookup.mockResolvedValueOnce(privateReview).mockRejectedValueOnce(new Error('cnb_forbidden'))
  await expect(read()).resolves.toEqual({ readOutcome: 'provider', review: privateReview })
  await expect(read()).rejects.toThrow('cnb_forbidden')

  const previousRequest = Promise.withResolvers<HostedReviewInfo>()
  lookup
    .mockReturnValueOnce(previousRequest.promise)
    .mockRejectedValueOnce(new Error('cnb_login_required'))
  const pending = read()
  const current = read()
  previousRequest.resolve(privateReview)
  await expect(current).rejects.toThrow('cnb_login_required')
  await expect(pending).resolves.toEqual({ readOutcome: 'provider', review: privateReview })
})
