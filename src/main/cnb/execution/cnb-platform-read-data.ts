import {
  normalizeCnbRepository,
  type CnbRepository
} from '../../../shared/cnb/identity/cnb-repository'

import {
  cnbIssueWebUrl,
  cnbPullWebUrl,
  type CnbIssueSummary,
  type CnbIssueDetail,
  type CnbPage,
  type CnbPullCheck,
  type CnbComment,
  type CnbPullDetail,
  type CnbPullSummary,
  type CnbReadIssuesParams,
  type CnbReadPullsParams
} from '../../../shared/cnb/contracts/cnb-platform-reads'
import {
  asString,
  canonicalNumber,
  checksFrom,
  commentsFrom,
  isRecord,
  itemsOf,
  labels,
  optionalAuthor,
  optionalDate,
  people
} from './cnb-platform-value-fields'

type CnbNumberRead = { repository: CnbRepository; number: string }

type CnbPlatformParamsByOperation = {
  'list-issues': CnbReadIssuesParams
  'get-issue': CnbNumberRead
  'list-pulls': CnbReadPullsParams
  'get-pull': CnbNumberRead
  'list-pull-files': CnbNumberRead
  'list-pull-commit-statuses': CnbNumberRead
  'list-issue-comments': CnbNumberRead
  'list-pull-comments': CnbNumberRead
  'set-issue-state': CnbNumberRead & { state: 'open' | 'closed' }
  'add-issue-assignee': CnbNumberRead & { person: string }
  'remove-issue-assignee': CnbNumberRead & { person: string }
  'add-pull-reviewer': CnbNumberRead & { person: string }
  'remove-pull-reviewer': CnbNumberRead & { person: string }
}

export type CnbPlatformReadName = keyof CnbPlatformParamsByOperation
type CnbPlatformTaggedParams = {
  [Name in CnbPlatformReadName]: { operation: Name } & CnbPlatformParamsByOperation[Name]
}
export type CnbPlatformReadParams<Name extends CnbPlatformReadName = CnbPlatformReadName> =
  CnbPlatformTaggedParams[Name] & { operation: Name }

export type CnbPlatformReadResult = {
  'list-issues': CnbPage<CnbIssueSummary>
  'get-issue': CnbIssueDetail
  'list-pulls': CnbPage<CnbPullSummary>
  'get-pull': CnbPullDetail
  'list-pull-files': unknown[]
  'list-pull-commit-statuses': CnbPullCheck[]
  'list-issue-comments': CnbComment[]
  'list-pull-comments': CnbComment[]
  'set-issue-state': boolean
  'add-issue-assignee': boolean
  'remove-issue-assignee': boolean
  'add-pull-reviewer': boolean
  'remove-pull-reviewer': boolean
}

type ParsePageItem<T> = (item: Record<string, unknown>, constraints: Constraints) => T | null
type Constraints = { repository: CnbRepository; number?: string }

/** A returned `data.path`/`data.number` is trusted only when it equals the explicit request. */
function identityMatches(data: Record<string, unknown>, constraints: Constraints): boolean {
  if ('path' in data) {
    const normalized = normalizeCnbRepository({
      host: constraints.repository.host,
      path: data.path
    })
    if (normalized?.path !== constraints.repository.path) {
      return false
    }
  }
  if (constraints.number && 'number' in data) {
    return canonicalNumber(data.number) === constraints.number
  }
  return true
}

function issueState(value: unknown): CnbIssueSummary['state'] {
  return value === 'open' || value === 'opened' ? 'open' : 'closed'
}

function pullState(value: unknown, isMerged: unknown, isWip: unknown): CnbPullSummary['state'] {
  if (isMerged === true || value === 'merged') {
    return 'merged'
  }
  if (value === 'closed' || value === 'close') {
    return 'closed'
  }
  if (value === 'draft' || ((value === 'open' || value === 'opened') && isWip === true)) {
    return 'draft'
  }
  return 'open'
}

/** `head`/`base` may be a branch string or an object with a `ref`. */
function refName(value: unknown): string | undefined {
  const ref = asString(isRecord(value) ? value.ref : value)
  return ref?.replace(/^refs\/heads\//, '') || undefined
}

function headShaFrom(data: Record<string, unknown>): string | undefined {
  const head = isRecord(data.head) ? data.head : null
  const candidate = asString(head?.sha ?? data.head_sha ?? data.headSha)
  return candidate && /^[0-9a-f]{7,64}$/i.test(candidate) ? candidate : undefined
}

function sourceRepositoryFrom(data: Record<string, unknown>): CnbRepository | undefined {
  const head = isRecord(data.head) ? data.head : null
  const headRepo = isRecord(head?.repo)
    ? head.repo
    : isRecord(data.head_repo)
      ? data.head_repo
      : null
  const raw = headRepo
    ? asString(headRepo.path ?? headRepo.full_name ?? headRepo.full_path)
    : asString(data.source_repository ?? data.sourceRepository)
  const repository = raw ? normalizeCnbRepository({ host: 'cnb.cool', path: raw }) : null
  return repository ?? undefined
}

function issueFrom(
  data: Record<string, unknown>,
  constraints: Constraints
): CnbIssueSummary | null {
  if (!identityMatches(data, constraints)) {
    return null
  }
  const number = constraints.number ?? canonicalNumber(data.number)
  const title = asString(data.title)
  if (!number || !title) {
    return null
  }
  const updatedAt = optionalDate(data.updated_at ?? data.updatedAt)
  const author = optionalAuthor(data.author ?? data.user)
  const assignees = people(data.assignees)
  const issueLabels = labels(data.labels)
  const body = asString(data.body)
  return {
    number,
    title,
    state: issueState(data.state),
    url: cnbIssueWebUrl(constraints.repository, number),
    ...(updatedAt ? { updatedAt } : {}),
    ...(author ? { author } : {}),
    ...(assignees ? { assignees } : {}),
    ...(issueLabels ? { labels: issueLabels } : {}),
    ...(body ? { body } : {})
  }
}

function pullFrom(
  data: Record<string, unknown>,
  constraints: Constraints,
  detail: boolean
): CnbPullDetail | null {
  if (!identityMatches(data, constraints)) {
    return null
  }
  const number = constraints.number ?? canonicalNumber(data.number)
  const title = asString(data.title)
  if (!number || !title) {
    return null
  }
  const updatedAt = optionalDate(data.updated_at ?? data.updatedAt)
  const author = optionalAuthor(data.author ?? data.user)
  const sourceBranch = refName(data.head ?? data.source_branch ?? data.sourceBranch)
  const targetBranch = refName(data.base ?? data.target_branch ?? data.targetBranch)
  const headSha = headShaFrom(data)
  const body = asString(data.body)
  const sourceRepository = sourceRepositoryFrom(data)
  const assignees = people(data.assignees)
  const reviewers = people(data.reviewers)
  const pullLabels = labels(data.labels)
  const mergeableState = asString(data.mergeable_state ?? data.mergeableState)
  const blockedOn = asString(data.blocked_on ?? data.blockedOn)
  return {
    number,
    title,
    state: pullState(data.state, data.is_merged, data.is_wip),
    url: cnbPullWebUrl(constraints.repository, number),
    ...(updatedAt ? { updatedAt } : {}),
    ...(author ? { author } : {}),
    ...(sourceBranch ? { sourceBranch } : {}),
    ...(targetBranch ? { targetBranch } : {}),
    ...(headSha ? { headSha } : {}),
    ...(detail && body ? { body } : {}),
    ...(sourceRepository ? { sourceRepository } : {}),
    ...(assignees ? { assignees } : {}),
    ...(reviewers ? { reviewers } : {}),
    ...(pullLabels ? { labels: pullLabels } : {}),
    ...(mergeableState ? { mergeableState } : {}),
    ...(blockedOn ? { blockedOn } : {})
  }
}

function pageOf<T>(data: unknown, constraints: Constraints, parse: ParsePageItem<T>): CnbPage<T> {
  const rawItems = itemsOf(data)
  const items = (rawItems ?? [])
    .filter(isRecord)
    .map((item) => parse(item, constraints))
    .filter((item): item is T => item !== null)
  const envelope = isRecord(data) ? data : null
  const rawTotal = envelope?.total ?? envelope?.total_count ?? envelope?.totalCount
  const rawPage = envelope?.page
  const rawPageSize = envelope?.page_size ?? envelope?.pageSize
  const total =
    typeof rawTotal === 'number' && Number.isSafeInteger(rawTotal) && rawTotal >= 0
      ? rawTotal
      : undefined
  const page =
    typeof rawPage === 'number' && Number.isSafeInteger(rawPage) && rawPage > 0
      ? rawPage
      : undefined
  const pageSize =
    typeof rawPageSize === 'number' && Number.isSafeInteger(rawPageSize) && rawPageSize > 0
      ? rawPageSize
      : undefined
  // Only a CLI-proven total establishes another page; a full page alone is not evidence.
  const hasMore =
    total !== undefined && page !== undefined && pageSize !== undefined && page * pageSize < total
  return { items, hasMore, ...(total !== undefined ? { total } : {}) }
}

export function decodeCnbIssuePageWithCreationTime(data: unknown, repository: CnbRepository) {
  return pageOf(data, { repository }, (item, constraints) => {
    const issue = issueFrom(item, constraints)
    return (
      issue && {
        issue,
        createdAt: Date.parse(asString(item.created_at ?? item.createdAt) ?? '') || 0
      }
    )
  })
}

export function decodeCnbMergedPullPage(data: unknown, repository: CnbRepository) {
  return pageOf(data, { repository }, (item, constraints) => {
    const pull = pullFrom(item, constraints, false)
    return pull?.state === 'merged' ? pull : null
  })
}

const decoders: {
  [Name in CnbPlatformReadName]: (
    data: unknown,
    constraints: Constraints
  ) => CnbPlatformReadResult[Name] | null
} = {
  'list-issues': (data, constraints) => pageOf(data, constraints, issueFrom),
  'list-pulls': (data, constraints) =>
    pageOf(data, constraints, (item, c) => pullFrom(item, c, false)),
  'get-issue': (data, constraints) => (isRecord(data) ? issueFrom(data, constraints) : null),
  'get-pull': (data, constraints) => (isRecord(data) ? pullFrom(data, constraints, true) : null),
  'list-pull-files': (data) => itemsOf(data) ?? [],
  'list-pull-commit-statuses': (data, constraints) => {
    // A mismatched envelope-level path proves the CLI answered a different repository.
    if (isRecord(data) && 'path' in data && !identityMatches(data, constraints)) {
      return null
    }
    return checksFrom(data)
  },
  'list-issue-comments': (data) => commentsFrom(data),
  'list-pull-comments': (data) => commentsFrom(data),
  'set-issue-state': () => true,
  'add-issue-assignee': () => true,
  'remove-issue-assignee': () => true,
  'add-pull-reviewer': () => true,
  'remove-pull-reviewer': () => true
}

export function decodeCnbPlatformData<Name extends CnbPlatformReadName>(
  params: CnbPlatformReadParams<Name>,
  data: unknown
): CnbPlatformReadResult[Name] | null {
  return decoders[params.operation](data, {
    repository: params.repository,
    ...('number' in params ? { number: params.number } : {})
  })
}
