import type { GongfengMr, GongfengPage } from '../../shared/gongfeng/gongfeng-contracts'
import { GongfengError } from '../gongfeng/gongfeng-error'

export type GongfengReviewSelector = {
  projectId: number
  iid?: number
  source?: { projectId: number; branch: string }
  targetBranch?: string
}

const maxPageSize = 100
const maxRows = 50 * maxPageSize

function nextReviewPage(rowsRead: number) {
  let page = 1
  let perPage = maxPageSize
  // Pick the farthest-reaching CLI page that still contains the last verified row.
  for (let size = maxPageSize; size > 0 && rowsRead > 0; size--) {
    const containingPage = Math.floor((rowsRead - 1) / size) + 1
    if (containingPage * size > page * perPage) {
      page = containingPage
      perPage = size
    }
  }
  return { page, perPage }
}

export async function findGongfengReview(
  selector: GongfengReviewSelector,
  readPage: (page: number, perPage: number) => Promise<GongfengPage<GongfengMr>>
): Promise<GongfengMr | null> {
  const seen = new Set<number>()
  const rows: GongfengMr[] = []
  let match: GongfengMr | null = null
  let conflictingSource = false
  while (rows.length < maxRows) {
    const { page, perPage } = nextReviewPage(rows.length)
    const { items, hasNextPage } = await readPage(page, perPage)
    const start = (page - 1) * perPage
    const overlap = rows.length - start
    if (
      items.length < overlap ||
      items.slice(0, overlap).some((item, index) => !sameGongfengReview(item, rows[start + index]))
    ) {
      throw new GongfengError('identity-mismatch')
    }
    if (items.length > perPage || (hasNextPage && items.length !== perPage)) {
      throw new GongfengError('invalid-response')
    }
    if (start + items.length > maxRows) {
      throw new GongfengError('limit')
    }
    for (const item of items.slice(overlap)) {
      if (
        seen.has(item.id) ||
        item.targetProjectId !== selector.projectId ||
        (selector.iid === undefined && item.state !== 'opened')
      ) {
        throw new GongfengError('identity-mismatch')
      }
      seen.add(item.id)
      rows.push(item)
      if (selector.iid !== undefined && item.iid !== selector.iid) {
        continue
      }
      if (selector.targetBranch && item.targetBranch !== selector.targetBranch) {
        continue
      }
      if (selector.source) {
        if (item.sourceBranch !== selector.source.branch) {
          continue
        }
        if (item.sourceProjectId !== selector.source.projectId) {
          conflictingSource = true
          continue
        }
      }
      if (match) {
        throw new GongfengError('identity-mismatch')
      }
      match = item
    }
    if (!hasNextPage) {
      if (start > 0) {
        const latest = await readPage(1, maxPageSize)
        if (
          !latest.hasNextPage ||
          latest.items.length !== maxPageSize ||
          latest.items.some((item, index) => !sameGongfengReview(item, rows[index]))
        ) {
          throw new GongfengError('identity-mismatch')
        }
      }
      if (!match && (conflictingSource || selector.iid !== undefined)) {
        throw new GongfengError('identity-mismatch')
      }
      return match
    }
  }
  throw new GongfengError('limit')
}

export function sameGongfengReview(a: GongfengMr, b: GongfengMr): boolean {
  return (
    a.id === b.id &&
    a.iid === b.iid &&
    a.sourceProjectId === b.sourceProjectId &&
    a.targetProjectId === b.targetProjectId &&
    a.sourceBranch === b.sourceBranch &&
    a.targetBranch === b.targetBranch &&
    a.state === b.state
  )
}
