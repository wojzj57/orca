import { cnbChecksTarget, fetchCnbPullChecks } from '@/runtime/repository-cnb/cnb-checks-client'
import {
  cnbRepoReadScopeKey,
  type CnbRepoReadTarget
} from '@/runtime/repository-cnb/cnb-repo-location'
import { createRuntimeRpcAbortError } from '@/runtime/rpc/calls/abortable-runtime-environment-call'
import type { PRCheckDetail } from '../../../../../shared/github/checks/check-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { AppState } from '../../types'
import { findRepoForGitHubOwner } from '../repositories/repository-routing'

function readScopeKey(repo: Repo, target: CnbRepoReadTarget, state: AppState): string {
  const status =
    target.target.kind === 'environment'
      ? state.runtimeStatusByEnvironmentId.get(target.target.environmentId)
      : undefined
  return cnbRepoReadScopeKey(repo, target, status)
}

export function readCnbChecksForRepository(
  get: () => AppState,
  repo: Repo | undefined,
  request: {
    repoId?: string
    repoPath: string
    ownerHostId?: string
    prNumber: number
    throwOnError?: boolean
  }
): Promise<PRCheckDetail[]> | null {
  const state = get()
  const target = repo ? cnbChecksTarget(repo, state) : null
  if (!repo || !target) {
    return null
  }

  // The host does not identify the CLI session in its reply, so each caller runs its own read.
  const scopeKey = readScopeKey(repo, target, state)
  return (async () => {
    try {
      const checks = await fetchCnbPullChecks({ target, prNumber: request.prNumber })
      const current = get()
      const currentRepo = findRepoForGitHubOwner(
        current,
        request.repoId,
        request.repoPath,
        request.ownerHostId
      )
      const currentTarget = currentRepo ? cnbChecksTarget(currentRepo, current) : null
      if (
        !currentRepo ||
        !currentTarget ||
        readScopeKey(currentRepo, currentTarget, current) !== scopeKey
      ) {
        throw createRuntimeRpcAbortError()
      }
      return checks
    } catch (error) {
      if (request.throwOnError) {
        throw error
      }
      return []
    }
  })()
}
