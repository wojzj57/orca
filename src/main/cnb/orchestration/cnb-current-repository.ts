import type { Repo } from '../../../shared/repository/repo-types'
import {
  getRepoSshConnectionId,
  isRepoOnCatalogHost,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { deriveGitRemoteIdentity } from '../../../shared/git/remotes/git-remote-identity'
import { quotePowerShellLiteral } from '../../../shared/shell/launch/powershell-native-argument'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { parseCnbRepository, type CnbRepository } from '../../../shared/cnb/identity/cnb-repository'
import { getLocalProjectWorktreeGitOptionsForRuntime } from '../../workspaces/execution-host/project-runtime-git-options'
import { resolveLocalWorkspaceRuntime } from '../../workspaces/execution-host/local-project-runtime-resolution'
import { probeGitRemoteIdentity } from '../../workspaces/catalog/repo-git-remote-identity'
import { isLocalGitRuntimeRouterInstalled } from '../../git/command-runner/host-routing/local-git-runtime-route'
import { blockedWslDistroForPath } from '../../wsl/filesystem/wsl-unc-access-gate'
import { getSshConnectionManager } from '../../ssh/targets/ssh-target-registry'
import { detectRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform-detection'
import { execHostCommand } from '../../ssh/remote-exec/remote-host-exec'
import { powerShellCommand } from '../../ssh/remote-exec/ssh-remote-powershell'

/** The live target is either a supported CNB repository, absent, or unavailable. */
export async function readCurrentCnbRepository(
  store: RuntimeStore,
  repo: Repo,
  signal?: AbortSignal,
  options: { background?: boolean } = {}
): Promise<CnbRepository | null | 'unavailable'> {
  const sshConnectionId = getRepoSshConnectionId(repo)
  if (sshConnectionId) {
    const connection = getSshConnectionManager()?.getConnection(sshConnectionId)
    if (!connection || connection.getState().status !== 'connected') {
      return 'unavailable'
    }
    try {
      const host = await detectRemoteHostPlatform(connection, { signal })
      if (!host) {
        return 'unavailable'
      }
      const command =
        host.commandDialect === 'powershell'
          ? powerShellCommand(
              `& git -C ${quotePowerShellLiteral(repo.path)} remote -v; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
            )
          : `git -C ${quotePosixShell(repo.path)} remote -v`
      const stdout = await execHostCommand(connection, host, command, { signal, timeoutMs: 5000 })
      return parseCnbRepository(deriveGitRemoteIdentity(stdout)?.remoteUrl ?? '')
    } catch {
      return 'unavailable'
    }
  }
  if (!isRepoOnCatalogHost(repo)) {
    return 'unavailable'
  }
  try {
    const runtime = resolveLocalWorkspaceRuntime(store, repo, repo.path)
    const gitOptions = getLocalProjectWorktreeGitOptionsForRuntime(repo, runtime)
    const cliDistro =
      runtime?.status === 'resolved' && runtime.runtime.kind === 'wsl'
        ? runtime.runtime.distro
        : null
    if (options.background) {
      if (await blockedWslDistroForPath(repo.path, gitOptions.wslDistro)) {
        return 'unavailable'
      }
      if (cliDistro && (await blockedWslDistroForPath('', cliDistro))) {
        return 'unavailable'
      }
    }
    const probe = await probeGitRemoteIdentity(repo.path, LOCAL_EXECUTION_HOST_ID, {
      ...gitOptions,
      ...(options.background && isLocalGitRuntimeRouterInstalled()
        ? { admissionTier: 'background' as const }
        : {}),
      signal
    })
    return probe.status === 'unavailable'
      ? 'unavailable'
      : probe.status === 'resolved'
        ? parseCnbRepository(probe.identity.remoteUrl)
        : null
  } catch {
    return 'unavailable'
  }
}
