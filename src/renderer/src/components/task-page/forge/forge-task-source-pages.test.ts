import { expect, it } from 'vitest'
import {
  forgeRowsOnPage,
  forgeSourcePageIsCleanEnd,
  forgeSourcePageIsNavigable,
  replaceForgeSourcePage
} from './forge-task-source-pages'

type Source = { key: string }
type Item = { id: number; updated: number }

const alpha = { key: 'alpha' }
const beta = { key: 'beta' }
const sourceKey = (source: Source): string => source.key
const itemKey = (item: Item): string => String(item.id)
const compare = (left: Item, right: Item): number => right.updated - left.updated

it('keeps cross-repository pages fixed while a later page and a source retry arrive', () => {
  const first = replaceForgeSourcePage<Source, Item>(
    [],
    0,
    [
      { source: alpha, items: [{ id: 1, updated: 10 }], hasMore: true },
      { source: beta, items: [{ id: 2, updated: 20 }], hasMore: true }
    ],
    sourceKey
  )
  const second = replaceForgeSourcePage(
    first,
    1,
    [
      { source: alpha, items: [{ id: 3, updated: 40 }], hasMore: false },
      { source: beta, items: [{ id: 2, updated: 20 }], hasMore: false, error: 'network' }
    ],
    sourceKey
  )
  const retried = replaceForgeSourcePage(
    second,
    1,
    [{ source: beta, items: [{ id: 4, updated: 50 }], hasMore: false }],
    sourceKey
  )

  expect(forgeRowsOnPage(first, 0, sourceKey, itemKey, compare).map(({ item }) => item.id)).toEqual(
    [2, 1]
  )
  expect(
    forgeRowsOnPage(second, 0, sourceKey, itemKey, compare).map(({ item }) => item.id)
  ).toEqual([2, 1])
  expect(
    forgeRowsOnPage(second, 1, sourceKey, itemKey, compare).map(({ item }) => item.id)
  ).toEqual([3])
  expect(
    forgeRowsOnPage(retried, 1, sourceKey, itemKey, compare).map(({ item }) => item.id)
  ).toEqual([4, 3])
  expect(retried[1]?.map(({ source }) => source.key)).toEqual(['alpha', 'beta'])
})

it('does not treat one source retry as the end of all sources or expose a failed page', () => {
  const partial = replaceForgeSourcePage<Source, Item>(
    [],
    1,
    [
      { source: alpha, items: [{ id: 3, updated: 40 }], hasMore: true },
      { source: beta, items: [], hasMore: true, error: 'network' }
    ],
    sourceKey
  )
  const retried = replaceForgeSourcePage(
    partial,
    1,
    [{ source: beta, items: [], hasMore: false }],
    sourceKey
  )
  const failed = replaceForgeSourcePage<Source, Item>(
    [],
    1,
    [
      { source: alpha, items: [], hasMore: true, error: 'network' },
      { source: beta, items: [], hasMore: true, error: 'network' }
    ],
    sourceKey
  )

  expect(forgeSourcePageIsCleanEnd(retried[1], 2)).toBe(false)
  expect(forgeSourcePageIsNavigable(1, failed[1])).toBe(false)
  expect(forgeSourcePageIsNavigable(1, retried[1])).toBe(true)
})
