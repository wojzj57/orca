import { describe, expect, it } from 'vitest'
import type { HostedReviewInfo } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { cnbOutcome } from './cnb-hosted-review-cache-scope'

const review: HostedReviewInfo = {
  provider: 'cnb',
  number: 42,
  title: 'Fix review',
  state: 'open',
  url: 'https://cnb.cool/team/repository/-/pulls/42',
  status: 'pending',
  updatedAt: '2026-12-06T00:00:00.000Z',
  mergeable: 'UNKNOWN'
}

describe('cnbOutcome', () => {
  it('refuses a different review returned by a host that ignored the exact link', () => {
    expect(cnbOutcome(review, 42).review).toEqual(review)
    expect(() => cnbOutcome({ ...review, number: 43 }, 42)).toThrow(
      'The CNB review did not match the linked pull request'
    )
    expect(() => cnbOutcome({ ...review, provider: 'github' }, 42)).toThrow(
      'The CNB review did not match the linked pull request'
    )
  })
})
