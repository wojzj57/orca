export type ForgeSourcePage<Source, Item> = {
  source: Source
  items: Item[]
  hasMore: boolean
  error?: string
}

export type ForgeSourcePageSlot<Source, Item> = ForgeSourcePage<Source, Item>[]

export function forgeSourcePageIsNavigable<Source, Item>(
  page: number,
  slot: ForgeSourcePageSlot<Source, Item> | null | undefined
): boolean {
  return (
    page === 0 ||
    Boolean(slot?.some(({ items, hasMore, error }) => !error && (items.length > 0 || hasMore)))
  )
}

export function forgeSourcePageIsCleanEnd<Source, Item>(
  slot: ForgeSourcePageSlot<Source, Item> | null | undefined,
  sourceCount: number
): boolean {
  return (
    sourceCount > 0 &&
    slot?.length === sourceCount &&
    slot.every(({ items, hasMore, error }) => !error && items.length === 0 && !hasMore)
  )
}

export function replaceForgeSourcePage<Source, Item>(
  pages: readonly (ForgeSourcePageSlot<Source, Item> | null)[],
  page: number,
  results: readonly ForgeSourcePage<Source, Item>[],
  sourceKey: (source: Source) => string
): (ForgeSourcePageSlot<Source, Item> | null)[] {
  const next = [...pages]
  while (next.length <= page) {
    next.push(null)
  }
  const previous = next[page] ?? []
  const bySource = new Map(previous.map((result) => [sourceKey(result.source), result]))
  for (const result of results) {
    bySource.set(sourceKey(result.source), result)
  }
  next[page] = [...bySource.values()]
  return next
}

export function forgeRowsOnPage<Source, Item>(
  pages: readonly (ForgeSourcePageSlot<Source, Item> | null)[],
  page: number,
  sourceKey: (source: Source) => string,
  itemKey: (item: Item) => string,
  compare: (left: Item, right: Item) => number
): { source: Source; item: Item }[] {
  const seen = new Set<string>()
  for (let index = 0; index < page; index += 1) {
    for (const result of pages[index] ?? []) {
      for (const item of result.items) {
        seen.add(JSON.stringify([sourceKey(result.source), itemKey(item)]))
      }
    }
  }
  const rows = (pages[page] ?? []).flatMap(({ source, items }) =>
    items.map((item) => ({ source, item }))
  )
  return rows
    .filter(({ source, item }) => {
      const key = JSON.stringify([sourceKey(source), itemKey(item)])
      if (seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })
    .sort((left, right) => compare(left.item, right.item))
}
