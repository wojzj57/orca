import { useEffect, useState } from 'react'
import { useShallow } from '@/store/shallow'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import type { Translate } from '@/i18n/use-translate'
import { selectRepoByIdForActiveWorkspace } from '@/store/repos/active-workspace-repository'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { resolveQualifiedWorktreeExecutionOwner } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import {
  getGlobalWindowsExecutionRuntimeContext,
  getLocalProjectExecutionRuntimeContext,
  getWslDistroFromPath
} from '@/runtime/hosts/preflight/local-preflight-context'
import { getCachedLocalProjectRuntimeWslContext } from '@/runtime/hosts/preflight/local-preflight-context-cache'
import { getProjectRuntimeFolder } from '@/runtime/hosts/wsl/local-project-runtime-workspace'
import { isRuntimeHostKnownUnreachable } from '@/runtime/hosts/connections/runtime-host-connection-state'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { cnbSourceProjectForRepo } from '@/runtime/repository-cnb/repository-cnb-account'
import { cnbScopeRpcErrorCode } from '@/runtime/repository-cnb/cnb-global-account-client'
import {
  getRepoExecutionHostId,
  getRepoSshConnectionId,
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { CnbAccountLocation } from '../../../../../shared/cnb/contracts/cnb-global-account'
import { normalizeCnbCliLocation } from '../../../../../shared/cnb/contracts/cnb-cli-contract'
import type { CnbErrorCode } from '../../../../../shared/cnb/identity/cnb-error-codes'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { useCnbAccountScopeOption } from './cnb-account-scope-options'

type IntegrationTarget =
  | { kind: 'unavailable' }
  | { kind: 'native' }
  | { kind: 'wsl'; distro: string }
  | { kind: 'environment'; environmentId: string; repo: Repo | null }

function selectCnbIntegrationTarget(
  state: AppState,
  defaultRuntimeEnvironmentId: string | null
): IntegrationTarget {
  const workspaceId = state.activeWorktreeId
  if (!workspaceId && !state.activeRepoId && defaultRuntimeEnvironmentId) {
    return { kind: 'environment', environmentId: defaultRuntimeEnvironmentId, repo: null }
  }
  if (workspaceId === FLOATING_TERMINAL_WORKTREE_ID) {
    return { kind: 'native' }
  }
  const folder = workspaceId && parseWorkspaceKey(workspaceId)?.type === 'folder'
  const worktreeOwner =
    workspaceId && !folder
      ? resolveQualifiedWorktreeExecutionOwner(
          selectWorktreesByRepo(state),
          state.repos,
          workspaceId,
          state.activeWorkspaceExecutionHostId
        )
      : null
  const repo = workspaceId
    ? (worktreeOwner?.owner ?? null)
    : selectRepoByIdForActiveWorkspace(state, state.activeRepoId)
  const hostId = workspaceId
    ? folder
      ? getResolvedExecutionHostIdForWorktree(state, workspaceId)
      : worktreeOwner?.hostId
    : repo
      ? getRepoExecutionHostId(repo)
      : LOCAL_EXECUTION_HOST_ID
  const host = parseRoutableExecutionHostId(hostId)
  if ((!workspaceId && state.activeRepoId && !repo) || (workspaceId && !folder && !repo)) {
    return { kind: 'unavailable' }
  }
  if (!host || host.kind === 'ssh' || (repo && getRepoSshConnectionId(repo))) {
    return { kind: 'unavailable' }
  }
  if (host.kind === 'runtime') {
    // A focused remote workspace must prove its project's runtime before we show an account.
    if (workspaceId && (!repo || getRepoExecutionHostId(repo) !== host.id)) {
      return { kind: 'unavailable' }
    }
    return { kind: 'environment', environmentId: host.environmentId, repo }
  }
  if (repo && getRepoExecutionHostId(repo) !== host.id) {
    return { kind: 'unavailable' }
  }
  if (folder) {
    const workspace = getProjectRuntimeFolder(state, workspaceId)?.workspace
    if (!workspace) {
      return { kind: 'unavailable' }
    }
    const distro = getWslDistroFromPath(workspace.folderPath)
    return distro ? { kind: 'wsl', distro } : { kind: 'native' }
  }
  const runtime = repo
    ? getLocalProjectExecutionRuntimeContext(
        state,
        workspaceId,
        undefined,
        getCachedLocalProjectRuntimeWslContext(),
        {
          repo,
          worktree: worktreeOwner?.worktree ?? { repoId: repo.id, path: repo.path }
        }
      )
    : getGlobalWindowsExecutionRuntimeContext(state)
  if (runtime?.status === 'repair-required') {
    const distro = runtime.repair.preferredRuntime.distro
    return distro ? { kind: 'wsl', distro } : { kind: 'unavailable' }
  }
  return runtime?.runtime.kind === 'wsl'
    ? { kind: 'wsl', distro: runtime.runtime.distro }
    : { kind: 'native' }
}

type PairedResolution =
  | { key: string; location: CnbAccountLocation; errorCode?: never }
  | { key: string; location?: never; errorCode: CnbErrorCode }

export function useCnbIntegrationScope(t: Translate, defaultRuntimeEnvironmentId: string | null) {
  const target = useAppStore(
    useShallow((state) => selectCnbIntegrationTarget(state, defaultRuntimeEnvironmentId))
  )
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  const repo = target.kind === 'environment' ? target.repo : null
  const serverStatus = useAppStoreKey('runtimeStatusByEnvironmentId', (value) =>
    environmentId ? value.get(environmentId) : undefined
  )
  const disconnected =
    serverStatus?.snapshot?.transport === 'disconnected' ||
    isRuntimeHostKnownUnreachable(serverStatus?.snapshot)
  const requestKey =
    repo &&
    environmentId &&
    JSON.stringify([
      environmentId,
      repo.id,
      repo.path,
      serverStatus?.connectionGeneration,
      serverStatus?.hostContactEpoch,
      serverStatus?.snapshot?.pairingRevision
    ])
  const [pairedResult, setPairedResult] = useState<PairedResolution | null>(null)

  useEffect(() => {
    if (!requestKey || !repo || !environmentId || disconnected) {
      return
    }
    const controller = new AbortController()
    const connection = { kind: 'environment' as const, environmentId }
    const scope = { target: connection, location: connection }
    void callRuntimeRpc<unknown>(
      connection,
      'cnb.getProjectAccountLocation',
      { project: cnbSourceProjectForRepo(connection, repo) },
      { signal: controller.signal, timeoutMs: 8_000 }
    )
      .then((value) => {
        if (controller.signal.aborted) {
          return
        }
        const location = normalizeCnbCliLocation(value)
        if (!location || location.kind === 'ssh') {
          setPairedResult({ key: requestKey, errorCode: 'cnb_format_error' })
          return
        }
        setPairedResult({
          key: requestKey,
          location:
            location.kind === 'wsl'
              ? { kind: 'environment-wsl', environmentId, distro: location.distro }
              : connection
        })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setPairedResult({ key: requestKey, errorCode: cnbScopeRpcErrorCode(scope, error) })
        }
      })
    return () => controller.abort()
  }, [repo, environmentId, requestKey, disconnected])

  const currentResult = pairedResult?.key === requestKey ? pairedResult : null
  const location =
    target.kind === 'environment'
      ? repo
        ? currentResult?.location
        : { kind: 'environment' as const, environmentId: target.environmentId }
      : target.kind === 'unavailable'
        ? null
        : target
  const option = useCnbAccountScopeOption(t, location ?? null)
  const error = requestKey && disconnected ? 'cnb_target_unavailable' : currentResult?.errorCode
  return {
    option: requestKey && disconnected ? null : option,
    checking: Boolean(requestKey && !disconnected && !currentResult),
    error: error || undefined
  }
}
