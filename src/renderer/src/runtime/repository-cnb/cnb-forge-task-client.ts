import type {
  ForgeTask,
  ForgeTaskAction,
  ForgeTaskCheck,
  ForgeTaskDetail,
  ForgeTaskKind,
  ForgeTaskPage,
  ForgeTaskPerson,
  ForgeTaskState,
  ForgeTaskStateFilter
} from '../../../../shared/work-items/forge-task'
import type {
  CnbIssueSummary,
  CnbPullSummary,
  CnbComment,
  CnbPerson
} from '../../../../shared/cnb/contracts/cnb-platform-reads'
import { cnbIssueWebUrl, cnbPullWebUrl } from '../../../../shared/cnb/contracts/cnb-platform-reads'
import { isCanonicalCnbPullRequestNumber } from '../../../../shared/cnb/identity/cnb-pull-request'
import type { CnbRepoReadTarget } from './cnb-repo-location'
import { callCnbTask } from './cnb-tasks-client'
import {
  parseCnbPull,
  parseCnbTaskChecks,
  parseCnbTaskComments,
  parseCnbTaskDetail,
  parseCnbTaskPage
} from './cnb-forge-task-response'

export type CnbTaskFilters = {
  keyword?: string
  authors?: string[]
  assignees?: string[]
  reviewers?: string[]
  labels?: string[]
}

function paramsFor(target: CnbRepoReadTarget, number?: string): Record<string, unknown> {
  return {
    location: target.location,
    repository: target.repository,
    ...(target.project ? { project: target.project } : {}),
    ...(number ? { number } : {})
  }
}

function person(value: CnbPerson): ForgeTaskPerson {
  return { id: value.login, login: value.login, ...(value.name ? { name: value.name } : {}) }
}

function stateOf(value: CnbIssueSummary | CnbPullSummary): ForgeTaskState {
  return value.state === 'merged' || value.state === 'draft' || value.state === 'closed'
    ? value.state
    : 'open'
}

function mapItem(
  target: CnbRepoReadTarget,
  kind: ForgeTaskKind,
  value: CnbIssueSummary | CnbPullSummary
): ForgeTask {
  if (!isCanonicalCnbPullRequestNumber(value.number) || !value.title) {
    throw new Error('Invalid CNB task response')
  }
  const url =
    kind === 'issue'
      ? cnbIssueWebUrl(target.repository, value.number)
      : cnbPullWebUrl(target.repository, value.number)
  const pull = kind === 'review' ? parseCnbPull(value) : null
  const source = pull?.sourceRepository
  return {
    id: `${target.repository.path}:${kind}:${value.number}`,
    number: value.number,
    kind,
    title: value.title,
    url,
    state: stateOf(value),
    ...(value.updatedAt ? { updatedAt: value.updatedAt } : {}),
    ...(value.author ? { author: value.author } : {}),
    ...(value.labels ? { labels: value.labels } : {}),
    ...(value.assignees ? { assignees: value.assignees.map(person) } : {}),
    ...(pull?.reviewers ? { reviewers: pull.reviewers.map(person) } : {}),
    ...(pull?.sourceBranch ? { sourceBranch: pull.sourceBranch } : {}),
    ...(source ? { sourceCloneUrl: `https://${source.host}/${source.path}.git` } : {}),
    ...(pull?.headSha ? { sourceSha: pull.headSha } : {}),
    ...(pull?.targetBranch ? { targetBranch: pull.targetBranch } : {}),
    actions:
      kind === 'issue'
        ? { issueState: true, assignees: true }
        : {
            reviewers: pull?.state === 'open' || pull?.state === 'draft'
          },
    ...(pull?.blockedOn ? { mergeBlockedReason: pull.blockedOn } : {})
  }
}

function assertItem(target: CnbRepoReadTarget, item: ForgeTask): void {
  const expected =
    item.kind === 'issue'
      ? cnbIssueWebUrl(target.repository, item.number)
      : cnbPullWebUrl(target.repository, item.number)
  if (!isCanonicalCnbPullRequestNumber(item.number) || item.url !== expected) {
    throw new Error('CNB task no longer belongs to this repository')
  }
}

function mapComments(value: CnbComment[]): ForgeTaskDetail['comments'] {
  return value.map((comment) => ({
    id: comment.id,
    body: comment.body,
    ...(comment.author ? { author: comment.author } : {}),
    ...(comment.createdAt ? { createdAt: comment.createdAt } : {})
  }))
}

export async function readCnbTaskPage(
  target: CnbRepoReadTarget,
  kind: ForgeTaskKind,
  state: ForgeTaskStateFilter,
  page: number,
  pageSize: number,
  signal?: AbortSignal,
  filters: CnbTaskFilters = {}
): Promise<ForgeTaskPage> {
  const isIssue = kind === 'issue'
  const method = isIssue ? 'cnb.readIssues' : 'cnb.readPulls'
  const requestState =
    state === 'merged' && !isIssue
      ? 'merged'
      : state === 'closed'
        ? 'closed'
        : state === 'all'
          ? 'all'
          : 'open'
  const params = {
    ...paramsFor(target),
    state: requestState,
    page,
    pageSize,
    ...(isIssue && filters.keyword ? { keyword: filters.keyword } : {}),
    ...(filters.authors?.length ? { authors: filters.authors } : {}),
    ...(filters.assignees?.length ? { assignees: filters.assignees } : {}),
    ...(!isIssue && filters.reviewers?.length ? { reviewers: filters.reviewers } : {}),
    ...(filters.labels?.length ? { labels: filters.labels } : {})
  }
  const result = await callCnbTask(
    target.target,
    { method, params, parse: (value) => parseCnbTaskPage(value, kind) },
    signal
  )
  if (!Array.isArray(result.items)) {
    throw new Error('Invalid CNB task page')
  }
  const items = result.items.map((value) => mapItem(target, kind, value))
  return {
    items: state === 'draft' ? items.filter((item) => item.state === 'draft') : items,
    hasMore: result.hasMore === true
  }
}

export async function readCnbTaskDetail(
  target: CnbRepoReadTarget,
  item: ForgeTask,
  signal?: AbortSignal,
  includeComments = true
): Promise<ForgeTaskDetail> {
  assertItem(target, item)
  const issue = item.kind === 'issue'
  const params = paramsFor(target, item.number)
  const method = issue ? 'cnb.readIssue' : 'cnb.readPull'
  const read = await callCnbTask(
    target.target,
    { method, params, parse: (value) => parseCnbTaskDetail(value, item.kind) },
    signal
  )
  if (read.number !== item.number) {
    throw new Error('CNB task identity changed')
  }
  const detail: ForgeTaskDetail = {
    item: { ...item, ...mapItem(target, item.kind, read) },
    ...(read.body ? { body: read.body } : {})
  }
  if (!includeComments) {
    return detail
  }
  try {
    const comments = await callCnbTask(
      target.target,
      {
        method: issue ? 'cnb.readIssueComments' : 'cnb.readPullComments',
        params,
        parse: parseCnbTaskComments
      },
      signal
    )
    return { ...detail, comments: mapComments(comments) }
  } catch (error) {
    if (signal?.aborted) {
      throw error
    }
    return detail
  }
}

export async function readCnbTaskChecks(
  target: CnbRepoReadTarget,
  item: ForgeTask,
  signal?: AbortSignal
): Promise<ForgeTaskCheck[]> {
  assertItem(target, item)
  if (item.kind !== 'review') {
    return []
  }
  const checks = await callCnbTask(
    target.target,
    {
      method: 'cnb.readPullChecks',
      params: paramsFor(target, item.number),
      parse: parseCnbTaskChecks
    },
    signal
  )
  return checks.map((check, index) => ({
    id: `${item.id}:check:${index}`,
    name: check.name,
    state:
      check.state === 'success'
        ? 'passed'
        : check.state === 'failure' || check.state === 'error'
          ? 'failed'
          : check.state === 'pending'
            ? 'pending'
            : check.state === 'skipped'
              ? 'skipped'
              : 'unknown',
    ...(check.url ? { url: check.url } : {})
  }))
}

export async function updateCnbTask(
  target: CnbRepoReadTarget,
  item: ForgeTask,
  action: ForgeTaskAction
): Promise<void> {
  assertItem(target, item)
  await callCnbTask<boolean>(target.target, {
    method: 'cnb.updateTask',
    params: { ...paramsFor(target, item.number), itemKind: item.kind, action },
    parse: (value) => {
      if (value !== true) {
        throw new Error('CNB did not confirm the update')
      }
      return true
    }
  })
}

export async function searchCnbTaskPeople(
  target: CnbRepoReadTarget,
  item: ForgeTask,
  query: string
): Promise<ForgeTaskPerson[]> {
  assertItem(target, item)
  const login = query.trim()
  if (!login || !/^[\p{L}\p{N}_.-]{1,128}$/u.test(login)) {
    return []
  }
  const current = item.kind === 'issue' ? (item.assignees ?? []) : (item.reviewers ?? [])
  const matches = current.filter((person) =>
    person.login.toLocaleLowerCase().includes(login.toLocaleLowerCase())
  )
  return matches.some((person) => person.login.toLocaleLowerCase() === login.toLocaleLowerCase())
    ? matches
    : [...matches, { id: login, login, typed: true }]
}
