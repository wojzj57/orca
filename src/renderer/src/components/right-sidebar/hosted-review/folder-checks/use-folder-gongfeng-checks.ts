import { useCallback, useEffect, useState } from 'react'
import { shallow } from 'zustand/shallow'
import { useAppStore } from '@/store'
import {
  currentGongfengReviewEntry,
  folderGongfengReviewScope,
  gongfengReviewScope
} from '@/store/slices/hosted-review/gongfeng-review-scope'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import {
  getHostedReviewCacheKey,
  linkedReviewHintKey
} from '@/store/slices/hosted-review/hosted-review-cache-identity'
import type { GongfengChecksOutcome } from '../../checks-panel/presentation/gongfeng-status'
import type { ParentPrChecksRefreshCandidate } from './parent-pr-checks-refresh'
import type { ParentPrChecksRow } from './parent-pr-checks-row-types'
import { getLinkedReviewHints } from './parent-pr-checks-hosted-review-cache'

export function useFolderGongfengChecks(isVisible: boolean) {
  const reviewScopes = useAppStoreWithHostStatuses((s, statuses) => {
    const result = new Map<string, string | null>()
    for (const env of s.runtimeEnvironments) {
      result.set(env.id, gongfengReviewScope(env, statuses))
    }
    return result
  }, shallow)
  const [gongfengCheckOutcomes, setOutcomes] = useState(
    () => new Map<string, GongfengChecksOutcome>()
  )
  const onSummary = useCallback((key: string, outcome: GongfengChecksOutcome | null) => {
    setOutcomes((current) => {
      if ((current.get(key) ?? null) === outcome) {
        return current
      }
      const next = new Map(current)
      if (outcome === null) {
        next.delete(key)
      } else {
        next.set(key, outcome)
      }
      return next
    })
  }, [])
  const retainRows = useCallback((rows: readonly ParentPrChecksRow[]) => {
    const keys = new Set(rows.map((row) => row.gongfengCheckKey))
    setOutcomes((current) => {
      if ([...current.keys()].every((key) => keys.has(key))) {
        return current
      }
      return new Map([...current].filter(([key]) => keys.has(key)))
    })
  }, [])
  const clear = useCallback(() => setOutcomes(new Map()), [])
  useEffect(() => {
    if (!isVisible) {
      clear()
    }
  }, [isVisible, clear])
  const isConfirmedAbsent = useCallback(
    ({ repo, branch, worktree }: ParentPrChecksRefreshCandidate) => {
      const state = useAppStore.getState()
      const key = getHostedReviewCacheKey(
        repo.path,
        branch,
        state.settings,
        repo.id,
        repo.connectionId,
        repo.executionHostId,
        true
      )
      const entry = currentGongfengReviewEntry(
        state.hostedReviewCache[key],
        folderGongfengReviewScope(repo, reviewScopes),
        worktree.head
      )
      return (
        entry?.providerConfirmedAbsent === true &&
        entry.linkedReviewHintKey === linkedReviewHintKey(getLinkedReviewHints(worktree, repo))
      )
    },
    [reviewScopes]
  )
  return { reviewScopes, gongfengCheckOutcomes, onSummary, clear, retainRows, isConfirmedAbsent }
}
