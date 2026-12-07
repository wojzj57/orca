import type { CnbCliLocation } from '../../../shared/cnb/contracts/cnb-cli-contract'
import type { CnbErrorCode } from '../../../shared/cnb/identity/cnb-error-codes'
import { isRepoOnCatalogHost } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  resolveLocalWorkspaceRuntime,
  type ProjectRuntimeResolutionStore
} from '../../workspaces/execution-host/local-project-runtime-resolution'

export type CnbPlatformLocation = Exclude<CnbCliLocation, { kind: 'ssh' }>

/** The project runtime owns platform credentials even when the project uses a different Git binary. */
export function resolveCnbPlatformLocationForRepo(
  store: ProjectRuntimeResolutionStore,
  repo: Repo,
  workspacePath = repo.path
): { location: CnbPlatformLocation } | { error: CnbErrorCode } {
  if (!isRepoOnCatalogHost(repo)) {
    return { error: 'cnb_target_unavailable' }
  }
  const runtime = resolveLocalWorkspaceRuntime(store, repo, workspacePath)
  if (runtime?.status === 'repair-required') {
    return { error: 'cnb_target_unavailable' }
  }
  return {
    location:
      runtime?.runtime.kind === 'wsl'
        ? { kind: 'wsl', distro: runtime.runtime.distro }
        : { kind: 'native' }
  }
}
