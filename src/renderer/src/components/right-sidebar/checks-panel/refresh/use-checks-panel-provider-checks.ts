import { useCallback, useRef, useState, type RefObject } from 'react'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  nextChecksPollBackoffMs,
  type ChecksDetailPollingPolicy
} from '../../../../../../shared/github/checks/checks-detail-polling-policy'
import { gongfengFailure } from '../../../../../../shared/gongfeng/gongfeng-contracts'
import { isWslDistroNotRunningRefusal } from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-distro-not-running-refusal'
import { appStoreActions } from '@/store/actions'
import { runWithFinally } from '@/lib/run-with-finally'
import { checksPanelLoadErrorMessage } from '../review-data/checks-panel-forge-owner'
import { readGongfengPanelChecks } from '../review-data/gongfeng-panel-check-read'
import type { GongfengChecksRead } from '../presentation/gongfeng-checks-list'
import {
  checksPanelAsyncResultKey,
  checksPanelHostedReviewAsyncResultKey
} from './checks-panel-async-result-key'
import type { ChecksPanelPollingGroups } from './use-checks-panel-polling'

export function useChecksPanelProviderChecks(
  groupsRef: RefObject<ChecksPanelPollingGroups>,
  requestIdentity: string,
  requestIdentityRef: RefObject<string>,
  policyRef: RefObject<ChecksDetailPollingPolicy>
) {
  const providerChecksRequestRef = useRef<symbol | null>(null)
  const [gongfengChecksState, setGongfengChecksState] = useState<{
    identity: string
    read: GongfengChecksRead
  } | null>(null)
  const gongfengChecksRead =
    gongfengChecksState?.identity === requestIdentity ? gongfengChecksState.read : null
  const fetchChecks = useCallback(
    async ({
      force = false,
      prNumberOverride,
      wakeWslDistro = false,
      background = false
    }: {
      force?: boolean
      prNumberOverride?: number | null
      /** Opening the panel or tab: a user act that may start a stopped WSL distro. */
      wakeWslDistro?: boolean
      /** The panel's own timer: a paired host may answer from its last read at its cadence. */
      background?: boolean
    } = {}) => {
      const { workspace, checksRead, readTracking, review, activeRead } =
        groupsRef.current
      const {
        activeCnbReview,
        activeReview,
        prNumber,
        pr,
        prCacheKey,
        hostedReviewCacheKey
      } = review
      const { activeWorktree, repo, branch, reviewScope } = workspace
      const { fetchPRChecks } = appStoreActions
      const { setChecksLoading, setChecks, setChecksError } = checksRead
          const { pollIntervalRef, prevChecksRef } = readTracking
      const { isCurrentAsyncResult } = activeRead
      const activeGongfengReview = activeReview?.provider === 'gongfeng' ? activeReview : null
      const targetPRNumber =
        activeCnbReview?.number ?? activeGongfengReview?.number ?? prNumberOverride ?? prNumber
      if (!repo || !targetPRNumber) {
        return
      }
      const headSha = activeCnbReview?.headSha ?? activeGongfengReview?.headSha ?? pr?.headSha
      const requestKey =
        activeCnbReview || activeGongfengReview
          ? checksPanelHostedReviewAsyncResultKey(
              hostedReviewCacheKey,
              branch,
              activeCnbReview ? 'cnb' : 'gongfeng',
              targetPRNumber,
              undefined,
              headSha
            )
          : checksPanelAsyncResultKey(prCacheKey, branch, targetPRNumber, pr?.prRepo, headSha)
      const panelIdentity = requestIdentityRef.current
      const request = activeCnbReview || activeGongfengReview ? Symbol() : null
      if (request) {
        if (!isCurrentAsyncResult(requestKey)) {
          return
        }
        providerChecksRequestRef.current = request
        if (!activeGongfengReview) {
          setChecks(null)
        }
      }
      const isCurrent = (): boolean =>
        isCurrentAsyncResult(requestKey) &&
        (!request ||
          (providerChecksRequestRef.current === request &&
            requestIdentityRef.current === panelIdentity))
      setChecksLoading(true)
      await runWithFinally(
        async () => {
          try {
            if (activeGongfengReview) {
              if (!activeWorktree || reviewScope === null) {
                if (isCurrent()) {
                  setGongfengChecksState({
                    identity: panelIdentity,
                    read: gongfengFailure('disconnected')
                  })
                  policyRef.current.fail()
                }
                return
              }
              const read = await readGongfengPanelChecks({
                repo,
                worktree: activeWorktree,
                review: activeGongfengReview,
                wakeWslDistro,
                background
              })
              if (!isCurrent()) {
                return
              }
              setGongfengChecksState({ identity: panelIdentity, read: read.read })
              if (!read.read?.ok) {
                policyRef.current.fail()
                pollIntervalRef.current = nextChecksPollBackoffMs(pollIntervalRef.current, 'failed')
                return
              }
              setChecks(read.checks)
              const signature = policyRef.current.accept(read.checks)
              pollIntervalRef.current = nextChecksPollBackoffMs(
                pollIntervalRef.current,
                signature === prevChecksRef.current ? 'unchanged' : 'changed'
              )
              prevChecksRef.current = signature
              return
            }
            const result = await fetchPRChecks(
              repo.path,
              targetPRNumber,
              branch,
              headSha,
              activeCnbReview ? null : pr?.prRepo,
              {
                force,
                throwOnError: true,
                repoId: repo.id,
                repoOwnerExecutionHostId: getRepoExecutionHostId(repo),
                ...(wakeWslDistro ? { wakeWslDistro: true } : {}),
                ...(background ? { background: true } : {})
              }
            )
            if (!isCurrent()) {
              return
            }
            setChecks(result)

            // Unchanged details back off; a changed result restores the selected cadence.
            const signature = policyRef.current.accept(result)
            pollIntervalRef.current = nextChecksPollBackoffMs(
              pollIntervalRef.current,
              signature === prevChecksRef.current ? 'unchanged' : 'changed'
            )
            prevChecksRef.current = signature
          } catch (err) {
            if (!isCurrent()) {
              return
            }
            if (activeGongfengReview) {
              setGongfengChecksState({
                identity: panelIdentity,
                read: gongfengFailure('unavailable')
              })
            }
            // A stopped WSL distro is refused, not failed: the shown checks stay, Refresh starts it.
            if (!isWslDistroNotRunningRefusal(err)) {
              console.warn('Failed to fetch PR checks:', err)
            }
            setChecksError(checksPanelLoadErrorMessage(err, getRepoExecutionHostId(repo)))
            policyRef.current.fail()
            pollIntervalRef.current = nextChecksPollBackoffMs(pollIntervalRef.current, 'failed')
          }
        },
        () => {
          if (isCurrent()) {
            setChecksLoading(false)
          }
        }
      )
    },
    [groupsRef, requestIdentityRef, policyRef]
  )

  return { fetchChecks, gongfengChecksRead }
}
