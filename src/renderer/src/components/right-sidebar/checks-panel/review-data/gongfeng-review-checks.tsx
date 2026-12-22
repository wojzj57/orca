import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useEffect, useRef, useState } from 'react'
import { getGongfengChecks } from '@/runtime/repository-gongfeng/gongfeng-client'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { parseHostAuthorityKey } from '../../../../../../shared/execution-host/host-authority'
import { useProviderRuntimeSessionGeneration } from '@/runtime/hosts/observations/provider-runtime-context'
import { isRuntimeHostKnownUnreachable } from '@/runtime/hosts/connections/runtime-host-connection-state'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { matchesGongfengRead } from '@/store/slices/hosted-review/gongfeng-review-scope'
import { normalizePRCheckHeadSha } from '../../../../../../shared/github/checks/pr-check-head'
import {
  gongfengFailure,
  type GongfengChecksIdentity
} from '../../../../../../shared/gongfeng/gongfeng-contracts'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { gongfengCheckToPRCheckDetail } from '../presentation/gongfeng-check-presentation'
import { GongfengChecksList, type GongfengChecksRead } from '../presentation/gongfeng-checks-list'
import { gongfengChecksOutcome, type GongfengChecksOutcome } from '../presentation/gongfeng-status'

type ReviewProps = {
  repo: Repo
  worktree: Worktree
  review: HostedReviewInfo
  refreshing?: boolean
  manualRefreshGeneration?: number
  summaryKey?: string
  onSummary?: (key: string, outcome: GongfengChecksOutcome | null) => void
}

export function GongfengReviewChecks({
  repo,
  worktree,
  review,
  refreshing,
  manualRefreshGeneration,
  summaryKey,
  onSummary
}: ReviewProps) {
  const owner = getRepoExecutionHostId(repo)
  const authority = parseHostAuthorityKey(owner)
  const target = authority?.endpoint
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  const pairing = useAppStoreKey('runtimeEnvironments', (value) =>
    value.find((e) => e.id === environmentId)
  )
  const localScope = useAppStoreKey('settings', (value) => value?.localWindowsRuntimeDefault)
  const generation = useProviderRuntimeSessionGeneration()
  const connection = useRuntimeHostStatusSelector(
    environmentId,
    (s) => s?.connectionGeneration ?? 0
  )
  const contactEpoch = useRuntimeHostStatusSelector(environmentId, (s) => s?.hostContactEpoch ?? 0)
  const disconnected = useRuntimeHostStatusSelector(
    environmentId,
    (s) => isRuntimeHostKnownUnreachable(s?.snapshot) || s?.snapshot?.retired === true
  )
  const identity = review.gongfeng
  const head = normalizePRCheckHeadSha(review.headSha)
  const error =
    authority?.at !== 'local' || repo.connectionId
      ? 'unsupported-scope'
      : environmentId && (!pairing || disconnected)
        ? 'disconnected'
        : !identity ||
            identity.iid !== review.number ||
            !matchesGongfengRead(repo, worktree.linkedGongfengMR, review)
          ? 'identity-mismatch'
          : !head && review.state === 'open'
            ? review.gongfengHeadError === 'not-found'
              ? 'missing-branch'
              : (review.gongfengHeadError ?? 'missing-head')
            : null
  if (error || !identity || (!head && review.state === 'open')) {
    return (
      <GongfengChecksList
        worktreeId={worktree.id}
        contextKey={error ?? 'unresolved'}
        read={error ? { ok: false, error } : null}
      />
    )
  }
  const key = JSON.stringify([
    owner,
    pairing?.pairingRevision ?? pairing?.createdAt,
    generation,
    connection,
    contactEpoch,
    environmentId ? null : localScope,
    repo.id,
    repo.path,
    repo.connectionId,
    repo.gitRemoteIdentity?.canonicalKey,
    repo.gitRemoteIdentity?.originCanonicalKey,
    worktree.id,
    worktree.instanceId,
    worktree.branch,
    worktree.pushTarget,
    worktree.head,
    identity.projectId,
    identity.globalId,
    identity.iid,
    identity.sourceProjectId,
    identity.sourceBranch,
    head
  ])
  return (
    <GongfengChecksRequest
      key={key}
      repoId={repo.id}
      repoPath={repo.path}
      owner={owner}
      worktreeId={worktree.id}
      contextKey={key}
      identity={identity}
      head={head}
      refreshing={refreshing}
      manualRefreshGeneration={manualRefreshGeneration}
      summaryKey={summaryKey}
      onSummary={onSummary}
    />
  )
}

function GongfengChecksRequest({
  repoId,
  repoPath,
  owner,
  worktreeId,
  contextKey,
  identity,
  head,
  refreshing,
  manualRefreshGeneration = 0,
  summaryKey,
  onSummary
}: {
  repoId: string
  repoPath: string
  owner: string
  worktreeId: string
  contextKey: string
  identity: GongfengChecksIdentity
  head: string | undefined
} & Pick<ReviewProps, 'summaryKey' | 'onSummary' | 'refreshing' | 'manualRefreshGeneration'>) {
  const [read, setRead] = useState<GongfengChecksRead>(null)
  const lastManualRefresh = useRef(manualRefreshGeneration)
  const { projectId, globalId, iid, sourceProjectId, sourceBranch } = identity
  useEffect(() => {
    if (refreshing) {
      return
    }
    // A newly mounted MR or re-paired host cannot inherit a previous click.
    const wakeWslDistro = lastManualRefresh.current !== manualRefreshGeneration
    lastManualRefresh.current = manualRefreshGeneration
    let current = true
    setRead(null)
    if (summaryKey) {
      onSummary?.(summaryKey, null)
    }
    void getGongfengChecks(
      { repoPath, repoId, repoOwnerExecutionHostId: owner },
      { projectId, globalId, iid, sourceProjectId, sourceBranch },
      wakeWslDistro
    ).then(
      (result) => {
        if (current) {
          const accepted =
            result.ok && head && normalizePRCheckHeadSha(result.value.headSha) !== head
              ? gongfengFailure('identity-mismatch')
              : result
          setRead(accepted)
          if (summaryKey && accepted.ok) {
            onSummary?.(
              summaryKey,
              gongfengChecksOutcome(accepted.value.checks.map(gongfengCheckToPRCheckDetail))
            )
          }
        }
      },
      () => {
        if (current) {
          setRead(gongfengFailure('unavailable'))
        }
      }
    )
    return () => {
      current = false
    }
  }, [
    repoPath,
    repoId,
    owner,
    projectId,
    globalId,
    iid,
    sourceProjectId,
    sourceBranch,
    head,
    refreshing,
    manualRefreshGeneration,
    summaryKey,
    onSummary
  ])
  return (
    <GongfengChecksList
      read={refreshing ? null : read}
      worktreeId={worktreeId}
      contextKey={contextKey}
    />
  )
}
