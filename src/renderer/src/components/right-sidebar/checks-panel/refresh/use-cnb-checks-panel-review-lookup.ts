import { useEffect, useState } from 'react'
import { appStoreActions } from '@/store/actions'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { checksPanelLoadErrorMessage } from '../review-data/checks-panel-forge-owner'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { cnbLinkedReviewNumber } from './cnb-linked-review-number'

type Input = {
  activeWorktree: Worktree | null
  branch: string
  repo: Repo | null
  isPanelVisible: boolean
  isFolder: boolean
  isCnbReviewContext: boolean
  cnbReviewScopeKey: string
}

export function useCnbChecksPanelReviewLookup({
  activeWorktree,
  branch,
  repo,
  isPanelVisible,
  isFolder,
  cnbReviewScopeKey,
  isCnbReviewContext
}: Input) {
  const { fetchHostedReviewForBranch } = appStoreActions
  const head = activeWorktree?.head ?? null
  const repoId = repo?.id
  const repoPath = repo?.path
  const owner = repo ? getRepoExecutionHostId(repo) : undefined
  const linkedCnbPR = repo ? cnbLinkedReviewNumber(repo, activeWorktree) : null
  const lookupKey =
    isCnbReviewContext && isPanelVisible && !isFolder && branch && repoId
      ? JSON.stringify([repoId, repoPath, owner, branch, head, linkedCnbPR, cnbReviewScopeKey])
      : ''
  const [settled, setSettled] = useState<{ key: string; error?: string }>({ key: '' })
  const [previousKey, setPreviousKey] = useState(lookupKey)
  if (previousKey !== lookupKey) {
    setPreviousKey(lookupKey)
    setSettled({ key: '' })
  }
  useEffect(() => {
    if (!lookupKey || !repoId || !repoPath || !owner) {
      return
    }
    const controller = new AbortController()
    void fetchHostedReviewForBranch(repoPath, branch, {
      userRefresh: true,
      repoId,
      repoOwnerExecutionHostId: owner,
      currentHeadOid: head,
      linkedCnbPR,
      admissionTier: 'interactive',
      signal: controller.signal,
      wakeWslDistro: true
    }).then(
      () => {
        if (!controller.signal.aborted) {
          setSettled({ key: lookupKey })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setSettled({ key: lookupKey, error: checksPanelLoadErrorMessage(error, owner) })
        }
      }
    )
    return () => controller.abort()
  }, [branch, fetchHostedReviewForBranch, head, linkedCnbPR, lookupKey, owner, repoId, repoPath])
  return {
    cnbReviewLookupPending: Boolean(lookupKey) && settled.key !== lookupKey,
    cnbReviewLookupError: settled.key === lookupKey ? settled.error : undefined
  }
}
