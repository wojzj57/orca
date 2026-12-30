import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { useChecksDetailTimer } from './use-checks-detail-timer'
import {
  ChecksDetailPollingPolicy,
  nextChecksPollBackoffMs
} from '../../../../../../shared/github/checks/checks-detail-polling-policy'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  gitLabPipelineJobsToPRChecks,
  gitLabPipelineToPRCheck
} from '../../../../../../shared/source-control/checks/gitlab/gitlab-pipeline-checks'
import { checksPanelHostedReviewAsyncResultKey } from './checks-panel-async-result-key'
import {
  fetchGitLabMRDetailsForChecks,
  gitLabMRCommentsToPRComments
} from '../review-data/gitlab-review-client'
import { checksPanelLoadErrorMessage } from '../review-data/checks-panel-forge-owner'
import { forgeOwnerHostIdForWorkspace } from '@/runtime/source-control/forge/forge-credential-target'
import { isWslDistroNotRunningRefusal } from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-distro-not-running-refusal'
import { translate } from '@/i18n/i18n'
import { runWithFinally } from '@/lib/run-with-finally'
import { useChecksPanelProviderChecks } from './use-checks-panel-provider-checks'
import type { GitLabProjectRef } from '../../../../../../shared/gitlab/gitlab-types'
import type { ChecksPanelGroups } from '../panel/panel-groups'

export type ChecksPanelPollingGroups = Pick<
  ChecksPanelGroups,
  'workspace' | 'panel' | 'checksRead' | 'commentsRead' | 'readTracking' | 'review' | 'activeRead'
>

export function useChecksPanelPolling(groups: ChecksPanelPollingGroups) {
  const { workspace, review } = groups
  const groupsRef = useRef(groups)
  const [policy] = useState(() => new ChecksDetailPollingPolicy())
  const policyRef = useRef(policy)
  useEffect(() => {
    groupsRef.current = groups
  })
  const {
    activeCnbReview,
    activeReview,
    activeGitLabReview,
    cnbReviewScopeKey,
    pr,
    prNumber,
    prCacheKey,
    hostedReviewCacheKey
  } = review
  const { activeWorktree, branch, repo, reviewScope, settings } = workspace
  const activeGongfengReview = activeReview?.provider === 'gongfeng' ? activeReview : null
  const hostedReview = activeCnbReview ?? activeGitLabReview ?? activeGongfengReview
  const requestIdentity = JSON.stringify([
    repo?.id,
    repo?.path,
    repo?.executionHostId,
    repo?.connectionId,
    workspace.activeWorktree?.hostId,
    branch,
    hostedReview?.provider ?? 'github',
    hostedReview?.number ?? prNumber,
    hostedReview?.headSha ?? pr?.headSha,
    activeGitLabReview?.gitlabProject?.host,
    activeGitLabReview?.gitlabProject?.path,
    pr?.prRepo?.owner,
    pr?.prRepo?.repo,
    pr?.prRepo?.host,
    hostedReview ? hostedReviewCacheKey : prCacheKey,
    ...(activeCnbReview ? [cnbReviewScopeKey, activeWorktree?.head] : []),
    ...(activeGongfengReview
      ? [
          reviewScope,
          settings?.localWindowsRuntimeDefault,
          activeWorktree?.id,
          activeWorktree?.instanceId,
          activeWorktree?.head,
          activeWorktree?.linkedGongfengMR,
          activeGongfengReview.gongfeng
        ]
      : [])
  ])
  const requestIdentityRef = useRef(requestIdentity)
  useLayoutEffect(() => {
    requestIdentityRef.current = requestIdentity
  }, [requestIdentity])
  const { fetchChecks, gongfengChecksRead } = useChecksPanelProviderChecks(
    groupsRef,
    requestIdentity,
    requestIdentityRef,
    policyRef
  )
  const latestGitLabReadRef = useRef<{ key: string } | null>(null)
  const sameFlushGitLabReadRef = useRef<{
    key: string
    read: ReturnType<typeof fetchGitLabMRDetailsForChecks>
  } | null>(null)

  const { stateRequestKey } = groups.activeRead
  useEffect(() => {
    // Leaving a review invalidates its read even if the next review never starts one.
    if (latestGitLabReadRef.current?.key !== stateRequestKey) {
      latestGitLabReadRef.current = null
      sameFlushGitLabReadRef.current = null
    }
  }, [stateRequestKey])

  const fetchGitLabDetails = useCallback(
    async ({
      mrNumberOverride,
      headShaOverride,
      projectRefOverride,
      commitAsCurrent = false,
      isRequestCurrent,
      background = false
    }: {
      mrNumberOverride?: number | null
      headShaOverride?: string | null
      projectRefOverride?: GitLabProjectRef
      commitAsCurrent?: boolean
      isRequestCurrent?: () => boolean
      /** A poll or tab entry: refused rather than booting a stopped WSL distro. */
      background?: boolean
    } = {}) => {
      const { workspace, checksRead, commentsRead, readTracking, review, activeRead } =
        groupsRef.current
      const { repo, branch, activeWorktree } = workspace
      const { setChecks, setChecksError, setChecksLoading } = checksRead
      const { setComments, setCommentsError, setCommentsLoading } = commentsRead
      const { asyncResultKeyRef, gitLabProjectRefRef, pollIntervalRef, prevChecksRef } =
        readTracking
      const { activeGitLabReview, hostedReviewCacheKey } = review
      const { isCurrentAsyncResult } = activeRead
      const targetMRNumber = mrNumberOverride ?? activeGitLabReview?.number ?? null
      // Why: the project must belong to the same review as the iid; a missing one stays out of the payload.
      const targetProjectRef =
        mrNumberOverride == null ? activeGitLabReview?.gitlabProject : projectRefOverride
      const targetHeadSha =
        headShaOverride === undefined ? (activeGitLabReview?.headSha ?? null) : headShaOverride
      if (!repo || !targetMRNumber) {
        return
      }
      const requestKey = checksPanelHostedReviewAsyncResultKey(
        hostedReviewCacheKey,
        branch,
        'gitlab',
        targetMRNumber,
        targetProjectRef,
        targetHeadSha
      )
      // Without commitAsCurrent the caller only reads for the selected review; skip a target the panel doesn't own.
      if (
        isRequestCurrent?.() === false ||
        (!commitAsCurrent && !isCurrentAsyncResult(requestKey))
      ) {
        return
      }
      if (commitAsCurrent) {
        asyncResultKeyRef.current = requestKey
      }
      const request = { key: requestKey }
      latestGitLabReadRef.current = request
      const ownsRead = (): boolean =>
        latestGitLabReadRef.current === request && isCurrentAsyncResult(requestKey)
      const canPublish = (): boolean => ownsRead() && isRequestCurrent?.() !== false
      setChecksLoading(true)
      setCommentsLoading(true)
      const reportGitLabError = (err: unknown): void => {
        if (!canPublish()) {
          return
        }
        if (!isWslDistroNotRunningRefusal(err)) {
          console.warn('Failed to fetch GitLab MR checks:', err)
        }
        // One MR details request contains both pipeline and discussion; report failure for both.
        const message = checksPanelLoadErrorMessage(err, getRepoExecutionHostId(repo))
        setChecksError(message)
        setCommentsError(message)
        policyRef.current.fail()
        pollIntervalRef.current = nextChecksPollBackoffMs(pollIntervalRef.current, 'failed')
      }
      await runWithFinally(
        async () => {
          try {
            const readArgs = {
              repoPath: repo.path,
              repoId: repo.id,
              iid: targetMRNumber,
              repoOwnerExecutionHostId: forgeOwnerHostIdForWorkspace(repo, activeWorktree),
              projectRef: targetProjectRef,
              background
            }
            const readKey = JSON.stringify(readArgs)
            const shared = background ? sameFlushGitLabReadRef.current : null
            const read =
              shared?.key === readKey ? shared.read : fetchGitLabMRDetailsForChecks(readArgs)
            if (background && read !== shared?.read) {
              // The timer and tab entry read in one effects flush; a later read must start fresh.
              sameFlushGitLabReadRef.current = { key: readKey, read }
              queueMicrotask(() => {
                sameFlushGitLabReadRef.current = null
              })
            }
            const details = await read
            if (!canPublish()) {
              return
            }
            if (details === null) {
              reportGitLabError(new Error('GitLab MR details are unavailable'))
              return
            }
            gitLabProjectRefRef.current = details.item.projectRef ?? null
            const result = gitLabPipelineJobsToPRChecks(details.pipelineJobs ?? [])
            const pipelineCheck = details.pipeline
              ? gitLabPipelineToPRCheck(
                  details.pipeline,
                  translate('auto.components.GitLabItemDialog.02cbe2de44', 'Pipeline'),
                  details.headSha
                )
              : null
            setChecks(result, pipelineCheck)
            setComments(gitLabMRCommentsToPRComments(details?.comments))
            const signature = policyRef.current.accept(result, pipelineCheck)
            pollIntervalRef.current = nextChecksPollBackoffMs(
              pollIntervalRef.current,
              signature === prevChecksRef.current ? 'unchanged' : 'changed'
            )
            prevChecksRef.current = signature
          } catch (err) {
            reportGitLabError(err)
          }
        },
        () => {
          if (ownsRead()) {
            setChecksLoading(false)
            setCommentsLoading(false)
          }
        }
      )
    },
    []
  )

  useChecksDetailTimer({
    groups,
    groupsRef,
    policyRef,
    requestIdentity,
    fetchChecks,
    fetchGitLabDetails
  })

  return { fetchChecks, fetchGitLabDetails, gongfengChecksRead }
}

export type ChecksPanelPollingState = ReturnType<typeof useChecksPanelPolling>
