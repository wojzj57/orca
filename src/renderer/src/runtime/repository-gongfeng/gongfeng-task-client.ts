import type { ForgeRepoSelector } from '../source-control/forge/forge-credential-target'
import type {
  ForgeTask,
  ForgeTaskAction,
  ForgeTaskCheck,
  ForgeTaskDetail,
  ForgeTaskKind,
  ForgeTaskPage,
  ForgeTaskPerson,
  ForgeTaskStateFilter
} from '../../../../shared/work-items/forge-task'
import {
  isGongfengMr,
  type GongfengCheck,
  type GongfengItem,
  type GongfengPerson,
  type GongfengResult,
  type GongfengTaskAction,
  type GongfengTaskIdentity
} from '../../../../shared/gongfeng/gongfeng-contracts'
import { gongfengReviewLink } from '../../../../shared/gongfeng/gongfeng-review-binding'
import {
  getGongfengChecks,
  getGongfengTaskDetail,
  listGongfengItems,
  searchGongfengTaskPeople as searchProviderPeople,
  updateGongfengTask as updateProviderTask
} from './gongfeng-client'

function value<T>(result: GongfengResult<T>): T {
  if (!result.ok) {
    throw new Error(`Gongfeng: ${result.error}`)
  }
  return result.value
}

function person(person: GongfengPerson): ForgeTaskPerson {
  return {
    id: String(person.id),
    login: person.username,
    ...(person.name && { name: person.name })
  }
}

function forgeTask(item: GongfengItem): ForgeTask {
  if (item.kind === 'mr' && !isGongfengMr(item)) {
    throw new Error('Invalid Gongfeng review identity')
  }
  const mr = isGongfengMr(item) ? item : null
  const review =
    mr &&
    gongfengReviewLink(item.url, {
      projectId: item.projectId,
      globalId: item.id,
      iid: item.iid,
      sourceProjectId: mr.sourceProjectId,
      sourceBranch: mr.sourceBranch
    })
  const state =
    item.state === 'merged'
      ? 'merged'
      : item.state === 'opened'
        ? mr?.isDraft
          ? 'draft'
          : 'open'
        : 'closed'
  return {
    id: `${item.projectId}:${item.id}${mr ? `:${mr.sourceProjectId}` : ''}`,
    number: String(item.iid),
    kind: item.kind === 'mr' ? 'review' : 'issue',
    title: item.title,
    url: item.url,
    state,
    ...(item.updatedAt && { updatedAt: item.updatedAt }),
    ...(item.author && { author: item.author }),
    ...(item.labels && { labels: item.labels }),
    ...(item.assignee && { assignees: [person(item.assignee)] }),
    ...(mr?.reviewers && { reviewers: mr.reviewers.map(person) }),
    ...(mr?.sourceBranch && { sourceBranch: mr.sourceBranch }),
    ...(mr?.sourceCloneUrl && { sourceCloneUrl: mr.sourceCloneUrl }),
    ...(mr?.headSha && { sourceSha: mr.headSha }),
    ...(mr?.targetBranch && { targetBranch: mr.targetBranch }),
    ...(review && { gongfengReview: review }),
    actions:
      item.kind === 'issue'
        ? { issueState: true, assignees: true, removeAssignees: false }
        : { reviewers: true }
  }
}

function identity(task: ForgeTask): GongfengTaskIdentity {
  const [project, global, source, extra] = task.id.split(':')
  const projectId = Number(project)
  const id = Number(global)
  const iid = Number(task.number)
  const sourceProjectId = source === undefined ? undefined : Number(source)
  if (
    extra !== undefined ||
    ![projectId, id, iid, ...(sourceProjectId === undefined ? [] : [sourceProjectId])].every(
      (number) => Number.isSafeInteger(number) && number > 0
    ) ||
    (task.kind === 'review' && sourceProjectId === undefined) ||
    (task.kind === 'issue' && sourceProjectId !== undefined)
  ) {
    throw new Error('Invalid Gongfeng task identity')
  }
  return {
    kind: task.kind === 'review' ? 'mr' : 'issue',
    projectId,
    id,
    iid,
    ...(sourceProjectId && { sourceProjectId }),
    ...(task.sourceBranch && { sourceBranch: task.sourceBranch })
  }
}

function check(check: GongfengCheck, index: number): ForgeTaskCheck {
  const status = check.status.toLowerCase()
  const state: ForgeTaskCheck['state'] = ['success', 'passed'].includes(status)
    ? 'passed'
    : ['failed', 'failure', 'error'].includes(status)
      ? 'failed'
      : ['pending', 'running', 'created'].includes(status)
        ? 'pending'
        : ['canceled', 'cancelled', 'skipped'].includes(status)
          ? 'skipped'
          : 'unknown'
  return {
    id: String(check.id ?? `${check.name}:${index}`),
    name: check.name,
    state,
    ...(check.url && { url: check.url })
  }
}

export async function readGongfengTaskPage(
  target: ForgeRepoSelector,
  kind: ForgeTaskKind,
  state: ForgeTaskStateFilter,
  page: number,
  pageSize: number,
  signal?: AbortSignal,
  wakeWslDistro = false
): Promise<ForgeTaskPage> {
  signal?.throwIfAborted()
  if (kind === 'review' && state === 'draft') {
    throw new Error('Gongfeng draft filter is unavailable')
  }
  if (kind === 'issue' && (state === 'draft' || state === 'merged')) {
    return { items: [], hasMore: false }
  }
  const providerState = state === 'open' || state === 'draft' ? 'opened' : state
  const result = value(
    await listGongfengItems(
      target,
      {
        kind: kind === 'review' ? 'mr' : 'issue',
        state: providerState,
        page,
        perPage: pageSize
      },
      wakeWslDistro
    )
  )
  signal?.throwIfAborted()
  return {
    items: result.items.map(forgeTask),
    hasMore: result.hasNextPage
  }
}

export async function readGongfengTaskDetail(
  target: ForgeRepoSelector,
  task: ForgeTask,
  signal?: AbortSignal,
  includeComments = true,
  includeSource = includeComments
): Promise<ForgeTaskDetail> {
  signal?.throwIfAborted()
  const detail = value(
    await getGongfengTaskDetail(target, identity(task), false, includeComments, includeSource)
  )
  signal?.throwIfAborted()
  return {
    item: forgeTask(detail.item),
    ...(detail.item.description && { body: detail.item.description }),
    ...(detail.comments && {
      comments: detail.comments.map((comment) => ({
        id: String(comment.id),
        body: comment.body,
        ...(comment.author && { author: comment.author }),
        ...(comment.createdAt && { createdAt: comment.createdAt })
      }))
    })
  }
}

export async function readGongfengTaskChecks(
  target: ForgeRepoSelector,
  task: ForgeTask,
  signal?: AbortSignal
): Promise<ForgeTaskCheck[]> {
  if (task.kind !== 'review') {
    return []
  }
  signal?.throwIfAborted()
  const selected = identity(task)
  const resolved =
    selected.sourceProjectId && selected.sourceBranch
      ? selected
      : identity(forgeTask(value(await getGongfengTaskDetail(target, selected, false, false)).item))
  if (!resolved.sourceProjectId || !resolved.sourceBranch) {
    throw new Error('Incomplete Gongfeng review identity')
  }
  const checks = value(
    await getGongfengChecks(target, {
      projectId: resolved.projectId,
      globalId: resolved.id,
      iid: resolved.iid,
      sourceProjectId: resolved.sourceProjectId,
      sourceBranch: resolved.sourceBranch
    })
  )
  signal?.throwIfAborted()
  if (task.sourceSha && task.sourceSha !== checks.headSha) {
    throw new Error('Gongfeng review head changed')
  }
  return checks.checks.map(check)
}

export async function updateGongfengTask(
  target: ForgeRepoSelector,
  task: ForgeTask,
  action: ForgeTaskAction
): Promise<ForgeTask> {
  let providerAction: GongfengTaskAction
  if (action.kind === 'issue-state') {
    providerAction = { kind: 'issue-state', state: action.state === 'open' ? 'opened' : 'closed' }
  } else if (action.kind === 'assignee' || action.kind === 'reviewer') {
    const personId = Number(action.personId)
    if (
      !Number.isSafeInteger(personId) ||
      personId <= 0 ||
      (action.kind === 'assignee' && action.remove)
    ) {
      throw new Error('Unsupported Gongfeng assignment')
    }
    providerAction =
      action.kind === 'assignee'
        ? { kind: 'assignee', personId }
        : { kind: 'reviewer', personId, remove: action.remove }
  } else {
    throw new Error('Unsupported Gongfeng action')
  }
  const item = value(await updateProviderTask(target, identity(task), providerAction))
  return forgeTask(item)
}

export async function searchGongfengTaskPeople(
  target: ForgeRepoSelector,
  task: ForgeTask,
  query: string
): Promise<ForgeTaskPerson[]> {
  if (!query.trim()) {
    return []
  }
  return value(await searchProviderPeople(target, identity(task), query)).map(person)
}
