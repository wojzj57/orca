import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  gongfengFailure,
  type GongfengAccountScopeResult,
  type GongfengErrorCode,
  type GongfengScope
} from '../../../../../shared/gongfeng/gongfeng-contracts'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { getGongfengAccountScope } from '@/runtime/repository-gongfeng/gongfeng-client'
import type { GongfengAccountTarget } from '../../settings/navigation/settings-navigation-types'

export function useGongfengConnection({
  target,
  distro,
  repoId,
  worktreeId,
  peer,
  error,
  visit
}: {
  target: RuntimeClientTarget | null
  distro: string | null
  repoId?: string
  worktreeId?: string
  peer: string
  error: GongfengErrorCode | null
  visit?: GongfengAccountTarget
}) {
  const request = useMemo(
    () => ({ target, distro, repoId, worktreeId, peer, error, visit }),
    [target, distro, repoId, worktreeId, peer, error, visit]
  )
  const generation = useRef(0)
  const activeRequest = useRef<typeof request | null>(null)
  const [answer, setAnswer] = useState<{
    request: typeof request
    result: GongfengAccountScopeResult | null
  } | null>(null)
  const read = useCallback(
    (expectedScope?: GongfengScope) => {
      if (request.error || !request.target) {
        return
      }
      const current = ++generation.current
      const directScope: GongfengScope = request.distro
        ? { kind: 'wsl', distro: request.distro }
        : { kind: 'native' }
      const scopeParams = request.repoId
        ? {
            repo: `id:${request.repoId}`,
            ...(request.worktreeId ? { worktreeId: request.worktreeId } : {})
          }
        : { scope: directScope }
      const params =
        expectedScope?.kind === 'wsl'
          ? { ...scopeParams, scope: expectedScope, wakeWslDistro: true }
          : scopeParams
      const settle = (result: GongfengAccountScopeResult) => {
        if (current === generation.current) {
          setAnswer({ request, result })
        }
      }
      void getGongfengAccountScope(request.target, params).then(settle, () =>
        settle(gongfengFailure('unavailable'))
      )
    },
    [request]
  )
  useEffect(() => {
    activeRequest.current = request
    read()
    return () => {
      activeRequest.current = null
      generation.current += 1
    }
  }, [read, request])
  const result: GongfengAccountScopeResult | null = error
    ? gongfengFailure(error)
    : answer?.request === request
      ? answer.result
      : null
  return {
    result,
    refresh: (wake = true) => {
      if (activeRequest.current !== request || !result || request.error || !request.target) {
        return
      }
      setAnswer({ request, result: null })
      read(wake ? (result.ok ? result.value.scope : result.scope) : undefined)
    }
  }
}
