import type { Repo } from '../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { CnbAccountLocation } from '../../../../shared/cnb/contracts/cnb-global-account'
import type { CnbRepository } from '../../../../shared/cnb/identity/cnb-repository'
import { parseCnbRepository } from '../../../../shared/cnb/identity/cnb-repository'
import type { CnbSourceProject } from '../../../../shared/cnb/identity/cnb-source-project'
import { cnbRuntimeTargetForRepo, cnbSourceProjectForRepo } from './repository-cnb-account'
import { resolveProjectExecutionRuntime } from '../../../../shared/execution-host/project-execution-runtime'
import { getWorkspaceRuntimePreference } from '../../../../shared/execution-host/project-runtime-preference'
import { deriveGlobalWindowsRuntimeDefaultFromLegacySettings } from '../../../../shared/execution-host/project-runtime-legacy-migration'
import { projectMatchesRepo } from '../../../../shared/project/project-repo-match'
import { getCachedLocalProjectRuntimeWslContext } from '@/runtime/hosts/preflight/local-preflight-context-cache'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import type { AppState } from '@/store/types'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeEnvironmentStatus } from '../../../../shared/remote-runtime/host-status/runtime-host-status'

export type CnbRepoReadTarget = {
  repository: CnbRepository
  target: RuntimeClientTarget
  location: CnbAccountLocation
  project?: CnbSourceProject
}

export function cnbRepoReadScopeKey(
  repo: Pick<Repo, 'id' | 'path' | 'executionHostId' | 'connectionId'>,
  target: CnbRepoReadTarget,
  status?: RuntimeEnvironmentStatus
): string {
  return JSON.stringify([
    repo.id,
    repo.path,
    getRepoExecutionHostId(repo),
    target.repository,
    target.target,
    target.location,
    target.project,
    status?.snapshot?.pairingRevision,
    status?.connectionGeneration,
    status?.hostContactEpoch,
    status?.snapshot?.transport === 'disconnected'
  ])
}

/**
 * Resolve the CNB execution location for a repo from its project's real runtime, not from cwd.
 * For paired projects, the owning runtime derives the platform location from the project registration.
 * A local WSL project names its distro, and this computer handles the other local projects.
 */
export function cnbLocationForRepo(
  repo: Repo,
  target: RuntimeClientTarget,
  state: Pick<AppState, 'projects' | 'settings'>
): CnbAccountLocation {
  if (target.kind === 'environment') {
    return { kind: 'environment', environmentId: target.environmentId }
  }
  if (getRendererAppPlatform() !== 'win32') {
    return { kind: 'native' }
  }
  const project = (state.projects ?? []).find((candidate) => projectMatchesRepo(candidate, repo.id))
  const wslContext = getCachedLocalProjectRuntimeWslContext()
  const projectId = project?.id ?? repo.id
  const resolution = resolveProjectExecutionRuntime({
    appPlatform: 'win32',
    projectId,
    projectRuntimePreference: getWorkspaceRuntimePreference(
      project?.localWindowsRuntimePreference,
      repo.path
    ),
    globalWindowsRuntimeDefault:
      state.settings?.localWindowsRuntimeDefault ??
      deriveGlobalWindowsRuntimeDefaultFromLegacySettings(state.settings).defaultRuntime,
    wslAvailable: wslContext.wslAvailable,
    availableWslDistros: wslContext.availableWslDistros
  })
  // An unreachable WSL project still names its distro: scope resolution will report it as
  // unavailable, never silently run the CLI as this computer's native user instead.
  const distro =
    resolution.status === 'resolved' && resolution.runtime.kind === 'wsl'
      ? resolution.runtime.distro
      : resolution.status === 'repair-required' && resolution.repair.preferredRuntime.distro
        ? resolution.repair.preferredRuntime.distro
        : null
  return distro ? { kind: 'wsl', distro } : { kind: 'native' }
}

/** Resolve the CNB repository identity, owning runtime, and its real execution location together. */
export function cnbTargetForRepo(
  repo: Repo,
  state: Pick<AppState, 'projects' | 'settings'>
): CnbRepoReadTarget | null {
  const repository = parseCnbRepository(repo.gitRemoteIdentity?.remoteUrl ?? '')
  if (!repository) {
    return null
  }
  const target = cnbRuntimeTargetForRepo(repo)
  return {
    repository,
    target,
    location: cnbLocationForRepo(repo, target, state),
    project: cnbSourceProjectForRepo(target, repo)
  }
}
