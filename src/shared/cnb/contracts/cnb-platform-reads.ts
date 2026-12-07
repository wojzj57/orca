/** Wire shapes for CNB platform reads, built only from fields the CLI actually returns. */
import type { CnbRepository } from '../identity/cnb-repository'

export type CnbPerson = { id: string; login: string; name?: string }

export type CnbIssueSummary = {
  number: string
  title: string
  state: 'open' | 'closed'
  url: string
  updatedAt?: string
  author?: string
  assignees?: CnbPerson[]
  labels?: string[]
}

export type CnbIssueDetail = CnbIssueSummary & { body?: string }

export type CnbPullSummary = {
  number: string
  title: string
  state: 'open' | 'merged' | 'closed' | 'draft'
  url: string
  updatedAt?: string
  author?: string
  sourceBranch?: string
  sourceRepository?: CnbRepository
  targetBranch?: string
  headSha?: string
  assignees?: CnbPerson[]
  reviewers?: CnbPerson[]
  labels?: string[]
  mergeableState?: string
  blockedOn?: string
}

export type CnbPullDetail = CnbPullSummary & {
  body?: string
}

/** A PR-level status check. `sha` is the CLI's aggregate SHA, not necessarily the PR head. */
export type CnbPullCheck = {
  name: string
  state: 'success' | 'failure' | 'pending' | 'error' | 'skipped' | 'neutral'
  url?: string
  sha?: string
  description?: string
}

export type CnbComment = { id: string; body: string; author?: string; createdAt?: string }

export type CnbPage<T> = {
  items: T[]
  /** True only when the CLI proves another page exists; callers must not infer it from a full page. */
  hasMore: boolean
  total?: number
}

export type CnbReadIssuesParams = {
  repository: CnbRepository
  state?: 'open' | 'closed' | 'all'
  page?: number
  pageSize?: number
  keyword?: string
  authors?: string[]
  assignees?: string[]
  labels?: string[]
}

export type CnbReadPullsParams = Omit<CnbReadIssuesParams, 'state' | 'keyword'> & {
  state?: 'open' | 'closed' | 'merged' | 'all'
  reviewers?: string[]
}

export type CnbReadPullParams = { repository: CnbRepository; number: string }
export type CnbReadPullChecksParams = CnbReadPullParams

/** Build the canonical web URLs for a CNB repository; never derive them from CLI output. */
export function cnbRepositoryWebUrl(repository: CnbRepository): string {
  return `https://${repository.host}/${repository.path}`
}

export function cnbIssueWebUrl(repository: CnbRepository, number: string): string {
  return `${cnbRepositoryWebUrl(repository)}/-/issues/${number}`
}

export function cnbPullWebUrl(repository: CnbRepository, number: string): string {
  return `${cnbRepositoryWebUrl(repository)}/-/pulls/${number}`
}
