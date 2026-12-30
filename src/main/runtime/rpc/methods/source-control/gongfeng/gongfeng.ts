import { defineMethod, type RpcContext } from '../../../core'
import {
  GongfengAccountScopeParams,
  GongfengChecksParams,
  GongfengItemsParams,
  GongfengProjectParams,
  GongfengStatusParams,
  GongfengTaskDetailParams,
  GongfengTaskPeopleParams,
  GongfengTaskUpdateParams
} from '#shared/rpc-contract/source-control/gongfeng-params'
import { isRepoOnCatalogHost, LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { isFolderRepo } from '#shared/repository/repo-kind'
import type { Repo } from '#shared/repository/repo-types'
import {
  GongfengError,
  getGongfengChecks,
  getGongfengProject,
  getGongfengStatus
} from '../../../../../gongfeng/gongfeng-client'
import {
  getGongfengTaskDetail,
  listGongfengItems,
  searchGongfengTaskPeople,
  updateGongfengTask
} from '../../../../../gongfeng/gongfeng-tasks'
import { gongfengResult } from '../../../../../gongfeng/gongfeng-error'
import { gongfengRepoScope } from '../../../../../gongfeng/gongfeng-execution'
import type {
  GongfengAccountScopeResult,
  GongfengRepositoryResult,
  GongfengScope
} from '#shared/gongfeng/gongfeng-contracts'
import type { z } from 'zod'
import { getLocalProjectReviewExecOptions } from '../../../../../workspaces/execution-host/project-runtime-git-options'
import { resolveLocalWorkspaceRuntime } from '../../../../../workspaces/execution-host/local-project-runtime-resolution'
import type { ForgeProviderRepositoryContext } from '../../../../../source-control/forge-provider'
import {
  guardWslUncPathAccess,
  type BlockedWslDistro
} from '../../../../../wsl/filesystem/wsl-unc-access-gate'
import {
  blockedWslDistroForExec,
  runAsWslExecUserAct
} from '../../../../../wsl/discovery/wsl-background-exec-gate'

async function worktreeRepository(
  runtime: RpcContext['runtime'],
  repo: Repo,
  worktreeId: string
): Promise<ForgeProviderRepositoryContext> {
  try {
    const worktree = await runtime.parts.catalog.showManagedWorktree(
      `id:${worktreeId}`,
      LOCAL_EXECUTION_HOST_ID
    )
    if (worktree.repoId !== repo.id || worktree.hostId !== LOCAL_EXECUTION_HOST_ID) {
      throw new GongfengError('unsupported-scope')
    }
    const projectRuntime = resolveLocalWorkspaceRuntime(
      runtime.parts.host.requireStore(),
      repo,
      worktree.path
    )
    if (projectRuntime?.status === 'repair-required') {
      throw new GongfengError('unsupported-scope')
    }
    return {
      repoPath: worktree.path,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      localGitExecOptions:
        projectRuntime?.runtime.kind === 'wsl'
          ? { gongfengScope: { distro: projectRuntime.runtime.distro } }
          : {}
    }
  } catch (error) {
    if (error instanceof GongfengError) {
      throw error
    }
    throw new GongfengError('unsupported-scope')
  }
}

async function repository(
  runtime: RpcContext['runtime'],
  selector: string,
  worktreeId?: string
): Promise<ForgeProviderRepositoryContext> {
  const repo = await runtime.showRepo(selector).catch(() => {
    throw new GongfengError('not-found')
  })
  if (!isRepoOnCatalogHost(repo)) {
    throw new GongfengError('unsupported-scope')
  }
  if (isFolderRepo(repo)) {
    throw new GongfengError('not-gongfeng')
  }
  if (worktreeId !== undefined) {
    return worktreeRepository(runtime, repo, worktreeId)
  }
  try {
    const localGitExecOptions = getLocalProjectReviewExecOptions(
      runtime.parts.host.requireStore(),
      repo
    )
    return { repoPath: repo.path, executionHostId: 'local', localGitExecOptions }
  } catch {
    throw new GongfengError('unsupported-scope')
  }
}

async function readGongfengRepository<T>(
  runtime: RpcContext['runtime'],
  repo: string,
  wakeWslDistro: boolean | undefined,
  read: (context: ForgeProviderRepositoryContext, scope: GongfengScope) => Promise<T>
): Promise<T> {
  const context = await repository(runtime, repo)
  const scope = gongfengRepoScope(context)
  if (scope.kind !== 'wsl') {
    return read(context, scope)
  }
  const wake = wakeWslDistro === true
  const localGitExecOptions = {
    ...context.localGitExecOptions,
    gongfengScope: { distro: scope.distro, wakeWslDistro: wake }
  }
  return guardWslUncPathAccess(
    context.repoPath,
    () => read({ ...context, localGitExecOptions }, scope),
    {
      wslDistro: scope.distro,
      wake
    }
  )
}

async function readTaskRepository<T>(
  runtime: RpcContext['runtime'],
  repo: string,
  wakeWslDistro: boolean | undefined,
  read: (context: ForgeProviderRepositoryContext) => Promise<T>
): Promise<GongfengRepositoryResult<T>> {
  let scope: GongfengScope | undefined
  const result = await gongfengResult(() =>
    readGongfengRepository(runtime, repo, wakeWslDistro, (context, resolved) => {
      scope = resolved
      return read(context)
    })
  )
  if (
    scope &&
    (result.ok ||
      result.error === 'signed-out' ||
      result.error === 'cli-missing' ||
      result.error === 'cli-incompatible')
  ) {
    return { ...result, scope }
  }
  return result
}

function sameAccountScope(expected: GongfengScope, resolved: GongfengScope): boolean {
  if (expected.kind === 'native' || resolved.kind === 'native') {
    return expected.kind === resolved.kind
  }
  return expected.distro.toLowerCase() === resolved.distro.toLowerCase()
}

async function accountScopeStatus(
  runtime: RpcContext['runtime'],
  scope: GongfengScope,
  wake: boolean
): Promise<GongfengAccountScopeResult> {
  if (scope.kind === 'wsl' && !wake) {
    let blocked: BlockedWslDistro | null
    try {
      blocked = await blockedWslDistroForExec(scope.distro)
    } catch {
      return { ok: false, error: 'unavailable', scope }
    }
    if (blocked?.state === 'stopped') {
      return { ok: false, error: 'wsl-stopped', scope }
    }
    if (blocked) {
      return { ok: false, error: 'unavailable', scope }
    }
  }
  const result = await gongfengResult(async () => {
    const read = () => getGongfengStatus(scope, runtime.parts.host.requireStore())
    const status =
      scope.kind === 'wsl' && wake ? await runAsWslExecUserAct(scope.distro, read) : await read()
    return { scope, status }
  })
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, scope }
}

async function readAccountScope(
  runtime: RpcContext['runtime'],
  params: z.output<typeof GongfengAccountScopeParams>
): Promise<GongfengAccountScopeResult> {
  const { repo, scope: expected, worktreeId, wakeWslDistro } = params
  const wake = wakeWslDistro === true
  if (repo === undefined) {
    return expected
      ? accountScopeStatus(runtime, expected, wake)
      : { ok: false, error: 'invalid-input' }
  }
  // A wake boots a distro, so the caller must name the account it expects.
  if (wake && !expected) {
    return { ok: false, error: 'invalid-input' }
  }
  const resolved = await gongfengResult(async () => {
    const context = await repository(runtime, repo, worktreeId)
    return gongfengRepoScope(context)
  })
  if (!resolved.ok) {
    return { ok: false, error: resolved.error }
  }
  const scope = resolved.value
  if (expected && !sameAccountScope(expected, scope)) {
    // A changed remote repo must not boot a different distro on Re-check.
    return { ok: false, error: 'identity-mismatch', scope }
  }
  return accountScopeStatus(runtime, scope, wake)
}

function unavailableAccountScope(): GongfengAccountScopeResult {
  return { ok: false, error: 'unavailable' }
}

export const GONGFENG_METHODS = [
  defineMethod({
    name: 'gongfeng.status',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: GongfengStatusParams,
    handler: ({ scope }, { runtime }) =>
      gongfengResult(() => getGongfengStatus(scope, runtime.parts.host.requireStore()))
  }),
  defineMethod({
    name: 'gongfeng.accountScope',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: GongfengAccountScopeParams,
    handler: (params, { runtime }) =>
      readAccountScope(runtime, params).catch(unavailableAccountScope)
  }),
  defineMethod({
    name: 'gongfeng.project',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: GongfengProjectParams,
    handler: ({ repo, wakeWslDistro }, { runtime }) =>
      readTaskRepository(runtime, repo, wakeWslDistro, getGongfengProject)
  }),
  defineMethod({
    name: 'gongfeng.items',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: GongfengItemsParams,
    handler: ({ repo, wakeWslDistro, ...options }, { runtime }) =>
      readTaskRepository(runtime, repo, wakeWslDistro, (context) =>
        listGongfengItems(context, options)
      )
  }),
  defineMethod({
    name: 'gongfeng.checks',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: GongfengChecksParams,
    handler: ({ repo, wakeWslDistro, ...identity }, { runtime }) =>
      gongfengResult(() =>
        readGongfengRepository(runtime, repo, wakeWslDistro, (context) =>
          getGongfengChecks(context, identity)
        )
      )
  }),
  defineMethod({
    name: 'gongfeng.taskDetail',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: GongfengTaskDetailParams,
    handler: ({ repo, wakeWslDistro, identity, includeComments, includeSource }, { runtime }) =>
      readTaskRepository(runtime, repo, wakeWslDistro, (context) =>
        getGongfengTaskDetail(context, identity, includeComments, includeSource)
      )
  }),
  defineMethod({
    name: 'gongfeng.taskPeople',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: GongfengTaskPeopleParams,
    handler: ({ repo, wakeWslDistro, identity, query }, { runtime }) =>
      readTaskRepository(runtime, repo, wakeWslDistro, (context) =>
        searchGongfengTaskPeople(context, identity, query)
      )
  }),
  defineMethod({
    name: 'gongfeng.taskUpdate',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: GongfengTaskUpdateParams,
    handler: ({ repo, wakeWslDistro, identity, action }, { runtime }) =>
      gongfengResult(() =>
        readGongfengRepository(runtime, repo, wakeWslDistro, (context) =>
          updateGongfengTask(context, identity, action)
        )
      )
  })
]
