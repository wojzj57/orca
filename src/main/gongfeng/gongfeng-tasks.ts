import type { ForgeProviderRepositoryContext } from '../source-control/forge-provider'
import {
  isGongfengMr,
  type GongfengItem,
  type GongfengListOptions,
  type GongfengPage,
  type GongfengPerson,
  type GongfengProject,
  type GongfengTaskAction,
  type GongfengTaskDetail,
  type GongfengTaskIdentity
} from '../../shared/gongfeng/gongfeng-contracts'
import { GONGFENG_SITE, isGongfengProjectPath } from '../../shared/gongfeng/gongfeng-remote'
import { GongfengError } from './gongfeng-error'
import {
  branchHead,
  listArgs,
  mrById,
  projectForPath,
  repositoryCli,
  repositoryPath
} from './gongfeng-client'
import {
  gongfengComment,
  gongfengItem,
  gongfengMr,
  gongfengPerson,
  id,
  pageRows,
  record
} from './gongfeng-response'

type Context = ForgeProviderRepositoryContext
type Cli = Awaited<ReturnType<typeof repositoryCli>>

export async function listGongfengItems(
  context: Context,
  options: GongfengListOptions
): Promise<GongfengPage<GongfengItem>> {
  const path = await repositoryPath(context)
  const cli = await repositoryCli(context)
  const project = await projectForPath(cli, path)
  const rows = pageRows(
    await cli.json(project.id, listArgs(options.kind, options)),
    options.perPage
  )
  return {
    items: rows.map((row) =>
      options.kind === 'mr' ? gongfengMr(row, project) : gongfengItem('issue', record(row), project)
    ),
    hasNextPage: rows.length === options.perPage
  }
}

async function taskByIdentity(
  cli: Cli,
  project: GongfengProject,
  identity: GongfengTaskIdentity
): Promise<GongfengItem> {
  if (project.id !== identity.projectId) {
    throw new GongfengError('identity-mismatch')
  }
  const item =
    identity.kind === 'mr'
      ? await mrById(cli, project, identity.id)
      : gongfengItem(
          'issue',
          record(await cli.json(project.id, ['issue', 'show', String(id(identity.id))])),
          project
        )
  if (item.id !== identity.id || item.iid !== identity.iid || item.kind !== identity.kind) {
    throw new GongfengError('identity-mismatch')
  }
  if (identity.kind === 'mr' && !isGongfengMr(item)) {
    throw new GongfengError('invalid-response')
  }
  if (isGongfengMr(item)) {
    const mr = item
    if (
      (identity.sourceProjectId !== undefined && mr.sourceProjectId !== identity.sourceProjectId) ||
      (identity.sourceBranch !== undefined && mr.sourceBranch !== identity.sourceBranch) ||
      (identity.headSha !== undefined && mr.headSha !== identity.headSha)
    ) {
      throw new GongfengError('identity-mismatch')
    }
  }
  return item
}

export async function getGongfengTaskDetail(
  context: Context,
  identity: GongfengTaskIdentity,
  includeComments = true,
  includeSource = includeComments
): Promise<GongfengTaskDetail> {
  const path = await repositoryPath(context)
  const cli = await repositoryCli(context)
  const project = await projectForPath(cli, path)
  let item = await taskByIdentity(cli, project, identity)
  if (isGongfengMr(item)) {
    let mr = item
    const review = await cli
      .json(project.id, ['review', 'mr-show', String(mr.id)])
      .catch(() => null)
    if (review) {
      const row = record(review)
      if (row.project_id !== project.id || row.reviewable_id !== mr.id) {
        throw new GongfengError('identity-mismatch')
      }
      if (Array.isArray(row.reviewers)) {
        const reviewers = row.reviewers.map(gongfengPerson)
        const validReviewers = reviewers.filter(
          (person): person is GongfengPerson => person !== undefined
        )
        if (validReviewers.length === reviewers.length) {
          mr = { ...mr, reviewers: validReviewers }
        }
      }
    }
    if (mr.state === 'opened' && !mr.headSha) {
      const headSha = await branchHead(cli, mr.sourceProjectId, mr.sourceBranch).catch(() => null)
      if (headSha) {
        mr = { ...mr, headSha }
      }
    }
    if (includeSource) {
      const sourcePath =
        mr.sourceProjectId === project.id
          ? project.path
          : await cli
              .json(mr.sourceProjectId, ['project', 'show', String(mr.sourceProjectId)])
              .then((value) => {
                const row = record(value)
                const path = row.path_with_namespace
                return row.id === mr.sourceProjectId &&
                  typeof path === 'string' &&
                  isGongfengProjectPath(path)
                  ? path
                  : null
              })
              .catch(() => null)
      if (sourcePath) {
        mr = { ...mr, sourceCloneUrl: `${GONGFENG_SITE}/${sourcePath}.git` }
      }
    }
    item = mr
  }
  const comments = includeComments
    ? await cli
        .json(project.id, [
          ...(identity.kind === 'issue' ? ['note', 'issue-list'] : ['mr', 'comments']),
          String(id(identity.id)),
          '--page',
          '1',
          '--per-page',
          '100'
        ])
        .then((rows) => pageRows(rows, 100).map(gongfengComment))
        .catch(() => undefined)
    : undefined
  return { item, ...(comments && { comments }) }
}

export async function searchGongfengTaskPeople(
  context: Context,
  identity: GongfengTaskIdentity,
  query: string
): Promise<GongfengPerson[]> {
  if (!query.trim() || query.length > 128) {
    throw new GongfengError('invalid-input')
  }
  const path = await repositoryPath(context)
  const cli = await repositoryCli(context)
  const project = await projectForPath(cli, path)
  await taskByIdentity(cli, project, identity)
  const rows = pageRows(
    await cli.json(project.id, [
      'project',
      'members',
      '--query',
      query.trim(),
      '--page',
      '1',
      '--per-page',
      '30'
    ]),
    30
  )
  return rows
    .map((value) => gongfengPerson(record(value).user ?? value))
    .filter((person): person is GongfengPerson => person !== undefined)
}

export async function updateGongfengTask(
  context: Context,
  identity: GongfengTaskIdentity,
  action: GongfengTaskAction
): Promise<GongfengItem> {
  const path = await repositoryPath(context)
  const cli = await repositoryCli(context)
  const project = await projectForPath(cli, path)
  await taskByIdentity(cli, project, identity)
  const globalId = String(id(identity.id))
  if (action.kind === 'issue-state' && identity.kind === 'issue') {
    await cli.json(project.id, [
      'issue',
      'update',
      globalId,
      '--state-event',
      action.state === 'closed' ? 'close' : 'reopen'
    ])
  } else if (action.kind === 'assignee' && identity.kind === 'issue') {
    await cli.json(project.id, [
      'issue',
      'update',
      globalId,
      '--assignee-id',
      String(id(action.personId))
    ])
  } else if (action.kind === 'reviewer' && identity.kind === 'mr') {
    await cli.json(project.id, [
      'review',
      action.remove ? 'remove' : 'invite',
      globalId,
      '--reviewer-id',
      String(id(action.personId))
    ])
  } else {
    throw new GongfengError('invalid-input')
  }
  return (await getGongfengTaskDetail(context, { ...identity, headSha: undefined }, false)).item
}
