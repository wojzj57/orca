import { isBranchNameValid } from '../../shared/git/branch-switch-target'
import type {
  GongfengChecks,
  GongfengChecksIdentity,
  GongfengListOptions,
  GongfengMr,
  GongfengPage,
  GongfengProject,
  GongfengScope,
  GongfengStatus
} from '../../shared/gongfeng/gongfeng-contracts'
import { isGongfengProjectPath, parseGongfengRemote } from '../../shared/gongfeng/gongfeng-remote'
import { readRemoteUrl } from '../git/remotes/remote-url-read-cache'
import { isStableMissingGitRemoteError } from '../git/remotes/stable-missing-git-remote-error'
import type { ForgeProviderRepositoryContext } from '../source-control/forge-provider'
import {
  GongfengBeforeCreateError,
  GongfengCommandNotStartedError,
  GongfengError
} from './gongfeng-error'
import { gongfengRepoScope, openGongfengCli } from './gongfeng-execution'
import { gongfengCheckoutStore, type GongfengCheckoutStore } from './gongfeng-checkout-paths'
import { readGongfengMrCommitTip } from './gongfeng-mr-check-head'
import {
  branchName,
  fullSha,
  gongfengCheck,
  gongfengMr,
  id,
  pageRows,
  record,
  textField
} from './gongfeng-response'

export { GongfengError } from './gongfeng-error'
type Context = ForgeProviderRepositoryContext
type Cli = Awaited<ReturnType<typeof openGongfengCli>>
type PageOptions = Omit<GongfengListOptions, 'kind'>

export function repositoryCli(context: Context): Promise<Cli> {
  return openGongfengCli(gongfengRepoScope(context), context.repoPath, context.localGitExecOptions)
}

export async function getGongfengStatus(
  scope: GongfengScope,
  store: GongfengCheckoutStore
): Promise<GongfengStatus> {
  const cli = await openGongfengCli(scope, undefined, { [gongfengCheckoutStore]: store })
  const user = record(await cli.json(null, ['user', 'me']))
  return {
    version: cli.version,
    osUser: cli.osUser,
    username: textField(user.username, 256),
    accountId: id(user.id)
  }
}

export async function repositoryPath(context: Context): Promise<string> {
  gongfengRepoScope(context)
  let remote: string | null
  try {
    remote = await readRemoteUrl(
      { repoPath: context.repoPath, ...context.localGitExecOptions },
      'origin'
    )
  } catch (error) {
    throw new GongfengError(isStableMissingGitRemoteError(error) ? 'not-gongfeng' : 'unavailable')
  }
  const path = remote && parseGongfengRemote(remote.trimEnd())
  if (!path) {
    throw new GongfengError('not-gongfeng')
  }
  return path
}

export async function projectForPath(cli: Cli, path: string): Promise<GongfengProject> {
  if (!isGongfengProjectPath(path)) {
    throw new GongfengError('invalid-input')
  }
  const row = record(await cli.json(path, ['project', 'show', path]))
  if (row.path_with_namespace !== path) {
    throw new GongfengError('identity-mismatch')
  }
  return {
    id: id(row.id),
    path,
    defaultBranch: row.default_branch ? branchName(row.default_branch) : null
  }
}

export async function getGongfengProject(
  context: Context,
  projectPath?: string
): Promise<GongfengProject> {
  const path = projectPath ?? (await repositoryPath(context))
  return projectForPath(await repositoryCli(context), path)
}

export function listArgs(kind: 'issue' | 'mr', { state, page, perPage }: PageOptions): string[] {
  if (
    !['opened', 'closed', 'all', ...(kind === 'mr' ? ['merged'] : [])].includes(state) ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 1000 ||
    !Number.isInteger(perPage) ||
    perPage < 1 ||
    perPage > 100
  ) {
    throw new GongfengError('invalid-input')
  }
  return [
    kind,
    'list',
    // CLI 0.5.0 treats "all" as a literal MR state and returns an empty page.
    ...(state === 'all' ? [] : ['--state', state]),
    '--page',
    String(page),
    '--per-page',
    String(perPage)
  ]
}

async function mrPage(
  cli: Cli,
  project: GongfengProject,
  options: PageOptions
): Promise<GongfengPage<GongfengMr>> {
  const rows = pageRows(await cli.json(project.id, listArgs('mr', options)), options.perPage)
  return {
    items: rows.map((row) => gongfengMr(row, project)),
    hasNextPage: rows.length === options.perPage
  }
}

export async function listGongfengMrs(
  context: Context,
  project: GongfengProject,
  options: PageOptions
): Promise<GongfengPage<GongfengMr>> {
  return mrPage(await repositoryCli(context), project, options)
}

export async function mrById(
  cli: Cli,
  project: GongfengProject,
  globalId: number
): Promise<GongfengMr> {
  const mr = gongfengMr(
    await cli.json(id(project.id), ['mr', 'show', String(id(globalId))]),
    project
  )
  if (mr.id !== globalId) {
    throw new GongfengError('identity-mismatch')
  }
  return mr
}

export async function getGongfengMr(
  context: Context,
  project: GongfengProject,
  globalId: number
): Promise<GongfengMr> {
  return mrById(await repositoryCli(context), project, globalId)
}

export async function branchHead(cli: Cli, projectId: number, branch: string): Promise<string> {
  const row = record(await cli.json(id(projectId), ['branch', 'show', branchName(branch)]))
  if (row.name !== branch) {
    throw new GongfengError('identity-mismatch')
  }
  const head = fullSha(record(row.commit).id)
  if (!head) {
    throw new GongfengError('invalid-response')
  }
  return head
}

export async function getGongfengBranchHead(
  context: Context,
  projectId: number,
  branch: string
): Promise<string> {
  return branchHead(await repositoryCli(context), projectId, branch)
}

export async function getGongfengChecks(
  context: Context,
  identity: GongfengChecksIdentity
): Promise<GongfengChecks> {
  const path = await repositoryPath(context)
  const cli = await repositoryCli(context)
  const project = await projectForPath(cli, path)
  if (project.id !== identity.projectId) {
    throw new GongfengError('identity-mismatch')
  }
  const mr = await mrById(cli, project, identity.globalId)
  if (
    mr.iid !== identity.iid ||
    mr.sourceProjectId !== identity.sourceProjectId ||
    mr.sourceBranch !== identity.sourceBranch
  ) {
    throw new GongfengError('identity-mismatch')
  }
  const headSha =
    mr.state === 'opened'
      ? await branchHead(cli, mr.sourceProjectId, mr.sourceBranch)
      : (mr.headSha ?? (await readGongfengMrCommitTip(cli, project.id, mr.id)))
  if (mr.state === 'opened' && mr.headSha && mr.headSha !== headSha) {
    throw new GongfengError('identity-mismatch')
  }
  const checks: GongfengChecks['checks'] = []
  // Bound the aggregate reply under the runtime transport limit, even for maximum-size URLs.
  for (let page = 1; page <= 4; page++) {
    const rows = pageRows(
      await cli.json(mr.sourceProjectId, [
        'commit-status',
        'list',
        headSha,
        '--page',
        String(page),
        '--per-page',
        '50'
      ]),
      50
    )
    checks.push(...rows.map((row) => gongfengCheck(row, headSha)))
    if (rows.length < 50) {
      return { headSha, checks }
    }
  }
  throw new GongfengError('limit')
}

export async function createGongfengMr(
  context: Context,
  project: GongfengProject,
  input: {
    sourceBranch: string
    targetBranch: string
    title: string
    description?: string
  }
): Promise<GongfengMr> {
  const { sourceBranch, targetBranch, title, description } = input
  let cli: Cli
  let confirmed: GongfengProject
  try {
    if (
      ![sourceBranch, targetBranch].every(
        (name) => typeof name === 'string' && name.length <= 1024 && isBranchNameValid(name)
      ) ||
      sourceBranch === targetBranch ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 512 ||
      title.includes('\0') ||
      (description !== undefined &&
        (typeof description !== 'string' ||
          description.length > 32_768 ||
          description.includes('\0')))
    ) {
      throw new GongfengError('invalid-input')
    }
    cli = await repositoryCli(context)
    confirmed = await projectForPath(cli, project.path)
    if (confirmed.id !== project.id) {
      throw new GongfengError('identity-mismatch')
    }
  } catch (error) {
    throw new GongfengBeforeCreateError(error instanceof GongfengError ? error.code : 'unavailable')
  }
  const mr = gongfengMr(
    await cli
      .json(confirmed.id, [
        'mr',
        'create',
        '--source-branch',
        sourceBranch,
        '--target-branch',
        targetBranch,
        '--title',
        title,
        ...(description ? ['--description', description] : [])
      ])
      .catch((error: unknown) => {
        if (error instanceof GongfengCommandNotStartedError) {
          throw new GongfengBeforeCreateError(error.code)
        }
        throw error
      }),
    confirmed
  )
  if (
    mr.sourceProjectId !== confirmed.id ||
    mr.sourceBranch !== sourceBranch ||
    mr.targetBranch !== targetBranch
  ) {
    throw new GongfengError('identity-mismatch')
  }
  return mr
}
