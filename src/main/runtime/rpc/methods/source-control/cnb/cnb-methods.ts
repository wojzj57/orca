import { defineMethod, defineStreamingMethod, InvalidArgumentError } from '../../../core'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { RpcContext } from '../../../core'
import {
  CnbGetRepositorySession,
  CnbReadRepository,
  CnbGetCliStatus
} from '#shared/rpc-contract/cnb/cnb-params'
import {
  CnbReadIssues,
  CnbReadPulls,
  CnbReadPull,
  CnbReadPullChecks,
  CnbReadIssue,
  CnbReadTaskComments,
  CnbUpdateTask
} from '#shared/rpc-contract/cnb/cnb-global-params'
import { CnbSessionOrchestrator } from '../../../../../cnb/orchestration/cnb-session-orchestrator'
import {
  CnbOrchestratorError,
  resolveProjectRow
} from '../../../../../cnb/orchestration/cnb-orchestrator-support'
import type { CnbLoginEvent } from '#shared/cnb/contracts/cnb-cli-contract'
import { resolveCnbPlatformLocationForRepo } from '../../../../../cnb/orchestration/cnb-platform-location'
import { getCnbCliStatus } from '../../../../../cnb/execution/cnb-cli-discovery'
import { orchestratorDeps, platformRead, throwCnbError, updateTask } from './cnb-platform-rpc'

function orchestratorFor(runtime: OrcaRuntimeService, context: RpcContext): CnbSessionOrchestrator {
  return new CnbSessionOrchestrator(orchestratorDeps(runtime, context))
}

function assertInteractiveCaller(
  context: RpcContext
): asserts context is RpcContext & { signal: AbortSignal } {
  const caller = context.caller
  if (caller?.kind !== 'desktop' && !(caller?.kind === 'paired-device' && caller.agent !== true)) {
    throw new InvalidArgumentError('CNB login requires an interactive Orca client')
  }
  if (!context.signal) {
    throw new InvalidArgumentError('CNB login requires a cancellable stream')
  }
}

export const CNB_METHODS = [
  defineStreamingMethod({
    name: 'cnb.login',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CnbReadRepository,
    handler: async ({ project }, context, emit) => {
      assertInteractiveCaller(context)
      const signal = context.signal
      const emitWhileConnected = (event: CnbLoginEvent): void => {
        if (!signal.aborted) {
          emit(event)
        }
      }
      emitWhileConnected({ kind: 'started' })
      try {
        await orchestratorFor(context.runtime, context).login(project, emitWhileConnected, signal)
      } catch (error) {
        emitWhileConnected({
          kind: 'failed',
          code: error instanceof CnbOrchestratorError ? error.code : 'cnb_operation_failed'
        })
      }
    }
  }),
  defineMethod({
    name: 'cnb.getRepositorySession',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbGetRepositorySession,
    handler: (params, context) =>
      orchestratorFor(context.runtime, context).getRepositorySession(params, context.signal)
  }),
  defineMethod({
    name: 'cnb.getProjectAccountLocation',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: { class: 'scoped', hostWindow: 'none', member: false } },
    params: CnbReadRepository,
    handler: ({ project }, context) => {
      const deps = orchestratorDeps(context.runtime, context)
      const repo = resolveProjectRow(deps, project)
      const resolved = resolveCnbPlatformLocationForRepo(deps.store, repo)
      if ('error' in resolved) {
        throwCnbError(resolved.error)
      }
      return resolved.location
    }
  }),
  defineMethod({
    name: 'cnb.readRepository',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbReadRepository,
    handler: (params, context) =>
      orchestratorFor(context.runtime, context).readRepository(params, context.signal)
  }),
  defineMethod({
    name: 'cnb.getCliStatus',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: { class: 'scoped', hostWindow: 'none', member: false } },
    params: CnbGetCliStatus,
    handler: (params) => getCnbCliStatus({ location: params.location, force: params.force })
  }),
  defineMethod({
    name: 'cnb.readIssues',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: { class: 'scoped', hostWindow: 'none', member: false } },
    params: CnbReadIssues,
    handler: (
      { location, repository, state, page, pageSize, project, keyword, authors, assignees, labels },
      context
    ) =>
      platformRead(
        'list-issues',
        location,
        {
          operation: 'list-issues',
          repository,
          ...(state ? { state } : {}),
          ...(page ? { page } : {}),
          ...(pageSize ? { pageSize } : {}),
          ...(keyword ? { keyword } : {}),
          ...(authors ? { authors } : {}),
          ...(assignees ? { assignees } : {}),
          ...(labels ? { labels } : {})
        },
        context,
        project
      )
  }),
  defineMethod({
    name: 'cnb.readPulls',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: { class: 'scoped', hostWindow: 'none', member: false } },
    params: CnbReadPulls,
    handler: (
      {
        location,
        repository,
        state,
        page,
        pageSize,
        project,
        authors,
        assignees,
        reviewers,
        labels
      },
      context
    ) =>
      platformRead(
        'list-pulls',
        location,
        {
          operation: 'list-pulls',
          repository,
          ...(state ? { state } : {}),
          ...(page ? { page } : {}),
          ...(pageSize ? { pageSize } : {}),
          ...(authors ? { authors } : {}),
          ...(assignees ? { assignees } : {}),
          ...(reviewers ? { reviewers } : {}),
          ...(labels ? { labels } : {})
        },
        context,
        project
      )
  }),
  defineMethod({
    name: 'cnb.readPull',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbReadPull,
    handler: ({ location, repository, number, project }, context) =>
      platformRead(
        'get-pull',
        location,
        { operation: 'get-pull', repository, number },
        context,
        project
      )
  }),
  defineMethod({
    name: 'cnb.readPullChecks',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbReadPullChecks,
    handler: ({ location, repository, number, project }, context) =>
      platformRead(
        'list-pull-commit-statuses',
        location,
        { operation: 'list-pull-commit-statuses', repository, number },
        context,
        project
      )
  }),
  defineMethod({
    name: 'cnb.readIssue',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbReadIssue,
    handler: ({ location, repository, number, project }, context) =>
      platformRead(
        'get-issue',
        location,
        { operation: 'get-issue', repository, number },
        context,
        project
      )
  }),
  defineMethod({
    name: 'cnb.readIssueComments',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbReadTaskComments,
    handler: ({ location, repository, number, project }, context) =>
      platformRead(
        'list-issue-comments',
        location,
        { operation: 'list-issue-comments', repository, number },
        context,
        project
      )
  }),
  defineMethod({
    name: 'cnb.readPullComments',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbReadTaskComments,
    handler: ({ location, repository, number, project }, context) =>
      platformRead(
        'list-pull-comments',
        location,
        { operation: 'list-pull-comments', repository, number },
        context,
        project
      )
  }),
  defineMethod({
    name: 'cnb.updateTask',
    permission: 'workspace',
    share: 'not-shared',
    callers: {
      phone: 'execution-host',
      teammate: { class: 'scoped', hostWindow: 'none', member: false }
    },
    params: CnbUpdateTask,
    handler: (params, context) => updateTask(params, context)
  })
]
