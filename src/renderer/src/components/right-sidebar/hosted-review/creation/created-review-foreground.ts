import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { getWorktreeGitIdentityDisplay } from '../../../../../../shared/worktree/row-display/git-identity-display'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { findIndexedReviewRepository } from '@/lib/workspace/ownership/repository-owner-index'
import { useAppStore } from '@/store/index'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { RendererReviewEligibility } from '@/store/slices/hosted-review/gongfeng-form-owner'
import {
  catalogGongfengProject,
  gongfengReviewEnvironmentId,
  repoGongfengReviewScope
} from '@/store/slices/hosted-review/gongfeng-review-scope'

export function captureCreatedReviewTarget(
  repo: Repo,
  worktreeId: string,
  branch: string,
  eligibility?: RendererReviewEligibility | null
) {
  const { activeWorktreeId, activeWorkspaceExecutionHostId, activeTabId, activeView } =
    useAppStore.getState()
  const executionHostId = getRepoExecutionHostId(repo)
  const readCheckout = () =>
    useAppStore.getState().getKnownWorktreeById(worktreeId, executionHostId)
  const original = readCheckout()
  const gongfeng = eligibility?.provider === 'gongfeng' ? eligibility : undefined
  const paired = gongfeng?.gongfengFormOwner
  const reviewScope = (current: Repo) =>
    repoGongfengReviewScope(
      current,
      useAppStore.getState().runtimeEnvironments,
      readRuntimeStatuses()
    )
  const initialScope = gongfeng && (paired?.scope ?? reviewScope(repo))
  const shouldApply = (row: Worktree | undefined): boolean => {
    const identity = row && getWorktreeGitIdentityDisplay(row)
    const currentRepo = findIndexedReviewRepository(
      useAppStore.getState().repos,
      repo.id,
      executionHostId
    )
    if (gongfeng && currentRepo) {
      const project = catalogGongfengProject(currentRepo)
      if (
        !gongfeng.gongfengCreateIdentity ||
        row?.identity?.key !== original?.identity?.key ||
        initialScope === null ||
        (project !== undefined && project !== gongfeng.gongfengCreateIdentity.projectPath) ||
        (gongfengReviewEnvironmentId(currentRepo) ?? undefined) !== paired?.environmentId ||
        reviewScope(currentRepo) !== initialScope
      ) {
        return false
      }
    }
    return Boolean(
      currentRepo?.path === repo.path &&
      currentRepo.connectionId === repo.connectionId &&
      original &&
      row &&
      row.id === worktreeId &&
      row.repoId === repo.id &&
      row.path === original.path &&
      row.instanceId === original.instanceId &&
      row.hostId === original.hostId &&
      row.runtimeOwnerEnvironmentId === original.runtimeOwnerEnvironmentId &&
      identity?.kind === 'branch' &&
      identity.branchName === branch
    )
  }
  const isCurrent = () => shouldApply(readCheckout())
  return {
    branch,
    worktreeId,
    repoId: repo.id,
    repoPath: repo.path,
    executionHostId,
    receiptGuard: gongfeng ? { isCurrent, paired } : undefined,
    gongfengIdentity: gongfeng?.gongfengCreateIdentity,
    shouldApply,
    isCurrent,
    isForeground(tab: 'checks' | 'source-control'): boolean {
      const now = useAppStore.getState()
      return (
        now.rightSidebarOpen &&
        now.rightSidebarTab === tab &&
        now.activeTabId === activeTabId &&
        now.activeView === activeView &&
        now.activeWorktreeId === activeWorktreeId &&
        now.activeWorkspaceExecutionHostId === activeWorkspaceExecutionHostId &&
        isCurrent()
      )
    }
  }
}

export type CreatedReviewTarget = ReturnType<typeof captureCreatedReviewTarget>
