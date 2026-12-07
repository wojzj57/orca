import { expect, it } from 'vitest'
import type { GongfengMr } from '../../shared/gongfeng/gongfeng-contracts'
import { findGongfengReview } from './gongfeng-review-identity'

const candidate: GongfengMr = {
  kind: 'mr',
  id: 907,
  iid: 4,
  projectId: 11,
  state: 'opened',
  sourceBranch: 'feature/a',
  targetBranch: 'main',
  targetProjectId: 11,
  sourceProjectId: 22,
  title: 'Review',
  url: 'https://git.woa.com/team/repo/merge_requests/4'
}
const selector = {
  projectId: 11,
  source: { projectId: 22, branch: 'feature/a' },
  targetBranch: 'main'
}

it('binds the unique source project and target across a complete stable project listing', async () => {
  const fork = { ...candidate, id: 908, iid: 5, sourceProjectId: 33 }
  const unrelated = Array.from({ length: 99 }, (_, i) => ({
    ...candidate,
    id: i + 1000,
    iid: i + 10,
    sourceBranch: 'other'
  }))
  const rows = [fork, ...unrelated, candidate]
  const page = async (n: number, perPage: number) => {
    const items = rows.slice((n - 1) * perPage, n * perPage)
    return { items, hasNextPage: items.length === perPage }
  }
  expect((await findGongfengReview(selector, page))?.id).toBe(907)
  expect((await findGongfengReview({ projectId: 11, iid: 5 }, page))?.id).toBe(908)
  await expect(
    findGongfengReview(selector, async () => ({ items: [fork], hasNextPage: false }))
  ).rejects.toThrow('identity-mismatch')
  await expect(
    findGongfengReview(selector, (n, perPage) =>
      n === 1 ? page(n, perPage) : Promise.reject(new Error('page unavailable'))
    )
  ).rejects.toThrow('page unavailable')
  rows.push(fork)
  await expect(findGongfengReview(selector, page)).rejects.toThrow('identity-mismatch')
})
