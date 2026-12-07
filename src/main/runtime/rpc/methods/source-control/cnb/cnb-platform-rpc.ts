import { InvalidArgumentError, type RpcContext } from '../../../core'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import {
  resolveProjectRow,
  resolveProjectForCommand,
  revalidateProject,
  type CnbOrchestratorDeps
} from '../../../../../cnb/orchestration/cnb-orchestrator-support'
import {
  cnbAccountEnvironmentId,
  type CnbAccountLocation
} from '../../../../../../shared/cnb/contracts/cnb-global-account'
import type { CnbErrorCode } from '../../../../../../shared/cnb/identity/cnb-error-codes'
import type { CnbSourceProject } from '../../../../../../shared/cnb/identity/cnb-source-project'
import {
  cnbRepositoriesEqual,
  type CnbRepository
} from '../../../../../../shared/cnb/identity/cnb-repository'
import { isRepoOnCatalogHost } from '../../../../../../shared/execution-host/execution-host'
import {
  resolveCnbCliEligibility,
  resolveCnbCliCandidate
} from '../../../../../cnb/execution/cnb-cli-discovery'
import { resolveScopeLocation } from '../../../../../cnb/execution/cnb-scope-runtime'
import {
  runCnbPlatformRead,
  type CnbPlatformReadName,
  type CnbPlatformReadParams,
  type CnbPlatformReadResult
} from '../../../../../cnb/execution/cnb-platform-commands'

export function orchestratorDeps(
  runtime: OrcaRuntimeService,
  context: RpcContext
): CnbOrchestratorDeps {
  return {
    store: runtime.requireStore(),
    resolveCliCandidate: resolveCnbCliCandidate,
    resolveCliEligibility: resolveCnbCliEligibility,
    endpointIsEnvironment: () => context.callerScope?.kind === 'runtime-paired'
  }
}

export function throwCnbError(code: CnbErrorCode): never {
  throw Object.assign(new Error(code), { code })
}

async function preparePlatformScope(
  location: CnbAccountLocation,
  repository: CnbRepository,
  context: RpcContext,
  project?: CnbSourceProject
) {
  const paired = context.callerScope?.kind === 'runtime-paired'
  const environmentId = cnbAccountEnvironmentId(location)
  if (paired !== Boolean(environmentId)) {
    throw new InvalidArgumentError('CNB scope belongs to another runtime')
  }
  if (!project) {
    if (location.kind === 'environment-wsl') {
      throw new InvalidArgumentError('Paired CNB WSL reads require a project')
    }
    const resolved = await resolveScopeLocation(location, paired)
    if ('error' in resolved) {
      throwCnbError(resolved.error)
    }
    return { location: resolved.location }
  }
  const endpoint = project.authority.endpoint
  if ((endpoint.kind === 'environment' ? endpoint.environmentId : null) !== environmentId) {
    throw new InvalidArgumentError('CNB project belongs to another runtime')
  }
  const deps = orchestratorDeps(context.runtime, context)
  if (!isRepoOnCatalogHost(resolveProjectRow(deps, project))) {
    throwCnbError('cnb_target_unavailable')
  }
  const snapshot = await resolveProjectForCommand(deps, project, context.signal)
  if (!cnbRepositoriesEqual(snapshot.repository, repository)) {
    throwCnbError('cnb_project_changed')
  }
  if (
    (location.kind === 'native' && snapshot.location.kind !== 'native') ||
    ((location.kind === 'wsl' || location.kind === 'environment-wsl') &&
      (snapshot.location.kind !== 'wsl' || snapshot.location.distro !== location.distro))
  ) {
    throwCnbError('cnb_target_unavailable')
  }
  return {
    location: snapshot.location,
    revalidate: () => revalidateProject(deps, project, snapshot, context.signal)
  }
}

/** A paired project's registered runtime selects its CLI location independently of Git. */
export async function platformRead<T extends CnbPlatformReadName>(
  operation: T,
  location: CnbAccountLocation,
  params: CnbPlatformReadParams<T>,
  context: RpcContext,
  project?: CnbSourceProject
): Promise<CnbPlatformReadResult[T]> {
  const scope = await preparePlatformScope(location, params.repository, context, project)
  const outcome = await runCnbPlatformRead({
    operation,
    params,
    location: scope.location,
    signal: context.signal
  })
  if (!outcome.ok) {
    throwCnbError(outcome.code)
  }
  await scope.revalidate?.()
  return outcome.value
}

export async function updateTask(
  params: {
    location: CnbAccountLocation
    repository: CnbRepository
    number: string
    project: CnbSourceProject
    itemKind: 'issue' | 'review'
    action:
      | { kind: 'issue-state'; state: 'open' | 'closed' }
      | { kind: 'assignee' | 'reviewer'; personId: string; remove: boolean }
  },
  context: RpcContext
): Promise<boolean> {
  const { repository, number, action, itemKind } = params
  const scope = await preparePlatformScope(params.location, repository, context, params.project)
  const location = scope.location
  const read = async (operation: 'get-issue' | 'get-pull') => {
    const outcome = await runCnbPlatformRead({
      operation,
      params: { operation, repository, number },
      location,
      signal: context.signal
    })
    if (!outcome.ok) {
      throwCnbError(outcome.code)
    }
    return outcome.value
  }
  await read(itemKind === 'issue' ? 'get-issue' : 'get-pull')
  if (action.kind === 'issue-state' && itemKind !== 'issue') {
    throw new InvalidArgumentError('Issue state action requires an issue')
  }
  if (action.kind === 'reviewer' && itemKind !== 'review') {
    throw new InvalidArgumentError('Reviewer action requires a pull request')
  }
  if (action.kind === 'assignee' && itemKind !== 'issue') {
    throw new InvalidArgumentError('Assignee action requires an issue')
  }
  await scope.revalidate?.()
  const request = { location, signal: context.signal }
  const outcome =
    action.kind === 'issue-state'
      ? await runCnbPlatformRead({
          ...request,
          operation: 'set-issue-state',
          params: { operation: 'set-issue-state', repository, number, state: action.state }
        })
      : action.kind === 'assignee'
        ? action.remove
          ? await runCnbPlatformRead({
              ...request,
              operation: 'remove-issue-assignee',
              params: {
                operation: 'remove-issue-assignee',
                repository,
                number,
                person: action.personId
              }
            })
          : await runCnbPlatformRead({
              ...request,
              operation: 'add-issue-assignee',
              params: {
                operation: 'add-issue-assignee',
                repository,
                number,
                person: action.personId
              }
            })
        : action.remove
          ? await runCnbPlatformRead({
              ...request,
              operation: 'remove-pull-reviewer',
              params: {
                operation: 'remove-pull-reviewer',
                repository,
                number,
                person: action.personId
              }
            })
          : await runCnbPlatformRead({
              ...request,
              operation: 'add-pull-reviewer',
              params: {
                operation: 'add-pull-reviewer',
                repository,
                number,
                person: action.personId
              }
            })
  if (!outcome.ok) {
    throwCnbError(outcome.code)
  }
  await scope.revalidate?.()
  return true
}
