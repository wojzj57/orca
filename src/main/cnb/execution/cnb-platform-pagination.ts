import type { CnbPage } from '../../../shared/cnb/contracts/cnb-platform-reads'
import type { CnbErrorCode } from '../../../shared/cnb/identity/cnb-error-codes'
import type { CnbRepository } from '../../../shared/cnb/identity/cnb-repository'
import {
  decodeCnbIssuePageWithCreationTime,
  decodeCnbMergedPullPage,
  decodeCnbPlatformData,
  type CnbPlatformReadName,
  type CnbPlatformReadParams,
  type CnbPlatformReadResult
} from './cnb-platform-read-data'

export type CnbPlatformReadOutcome<T> = { ok: true; value: T } | { ok: false; code: CnbErrorCode }

type ReadCnbData = (params: CnbPlatformReadParams) => Promise<CnbPlatformReadOutcome<unknown>>
type CnbPlatformListParams = CnbPlatformReadParams<'list-issues' | 'list-pulls'>

async function readPagePrefix<T>(
  params: CnbPlatformListParams,
  limit: number,
  read: ReadCnbData,
  parse: (data: unknown, repository: CnbRepository) => CnbPage<T>
): Promise<CnbPlatformReadOutcome<CnbPage<T>>> {
  const items: T[] = []
  const pageSize = Math.min(limit, 100)
  for (let page = 1; ; page += 1) {
    const result = await read({ ...params, page, pageSize })
    if (!result.ok) {
      return result
    }
    const sourcePage = parse(result.value, params.repository)
    if (sourcePage.total === undefined) {
      return { ok: false, code: 'cnb_format_error' }
    }
    items.push(...sourcePage.items)
    if (!sourcePage.hasMore || items.length >= limit) {
      return { ok: true, value: { ...sourcePage, items } }
    }
  }
}

async function readSingleCnbQuery<Name extends CnbPlatformReadName>(
  params: CnbPlatformReadParams<Name> & CnbPlatformReadParams,
  read: ReadCnbData
): Promise<CnbPlatformReadOutcome<CnbPlatformReadResult[Name]>> {
  const result = await read(params)
  if (!result.ok) {
    return result
  }
  const value = decodeCnbPlatformData<Name>(params, result.value)
  return value === null ? { ok: false, code: 'cnb_format_error' } : { ok: true, value }
}

const queries: {
  [Name in CnbPlatformReadName]: (
    params: CnbPlatformReadParams<Name>,
    read: ReadCnbData
  ) => Promise<CnbPlatformReadOutcome<CnbPlatformReadResult[Name]>>
} = {
  'list-issues': async (params, read) => {
    if (params.state !== 'all') {
      return readSingleCnbQuery(params, read)
    }
    const pageSize = params.pageSize ?? 10
    const end = (params.page ?? 1) * pageSize
    const [open, closed] = await Promise.all([
      readPagePrefix({ ...params, state: 'open' }, end, read, decodeCnbIssuePageWithCreationTime),
      readPagePrefix({ ...params, state: 'closed' }, end, read, decodeCnbIssuePageWithCreationTime)
    ])
    if (!open.ok) {
      return open
    }
    if (!closed.ok) {
      return closed
    }
    const issues = [...open.value.items, ...closed.value.items].sort(
      (a, b) => b.createdAt - a.createdAt
    )
    const total =
      open.value.total !== undefined && closed.value.total !== undefined
        ? open.value.total + closed.value.total
        : undefined
    return {
      ok: true,
      value: {
        items: issues.slice(end - pageSize, end).map(({ issue }) => issue),
        hasMore: issues.length > end || (total !== undefined && total > end),
        ...(total !== undefined ? { total } : {})
      }
    }
  },
  'list-pulls': async (params, read) => {
    if (params.state !== 'merged') {
      return readSingleCnbQuery(params, read)
    }
    const pageSize = params.pageSize ?? 10
    const end = (params.page ?? 1) * pageSize
    const result = await readPagePrefix(
      { ...params, state: 'closed' },
      end + 1,
      read,
      decodeCnbMergedPullPage
    )
    if (!result.ok) {
      return result
    }
    const { items, hasMore, total } = result.value
    return {
      ok: true,
      value: {
        items: items.slice(end - pageSize, end),
        hasMore: items.length > end,
        ...(!hasMore && total !== undefined ? { total: items.length } : {})
      }
    }
  },
  'get-issue': readSingleCnbQuery,
  'get-pull': readSingleCnbQuery,
  'list-pull-files': readSingleCnbQuery,
  'list-pull-commit-statuses': readSingleCnbQuery,
  'list-issue-comments': readSingleCnbQuery,
  'list-pull-comments': readSingleCnbQuery,
  'set-issue-state': readSingleCnbQuery,
  'add-issue-assignee': readSingleCnbQuery,
  'remove-issue-assignee': readSingleCnbQuery,
  'add-pull-reviewer': readSingleCnbQuery,
  'remove-pull-reviewer': readSingleCnbQuery
}

export function readCnbPlatformQuery<Name extends CnbPlatformReadName>(
  params: CnbPlatformReadParams<Name>,
  read: ReadCnbData
): Promise<CnbPlatformReadOutcome<CnbPlatformReadResult[Name]>> {
  return queries[params.operation](params, read)
}
