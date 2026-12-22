import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  gongfengFailure,
  type GongfengRepositoryResult
} from '../../../../../shared/gongfeng/gongfeng-contracts'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useProviderRuntimeSessionGeneration } from '@/runtime/hosts/observations/provider-runtime-context'
import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import type { GongfengTaskProject } from './gongfeng-task-project'

export function useGongfengTaskRead<T>(
  project: GongfengTaskProject | null,
  query: string,
  read: (
    project: GongfengTaskProject,
    wakeWslDistro: boolean
  ) => Promise<GongfengRepositoryResult<T>>
) {
  const host = parseExecutionHostId(project?.hostId)
  const environmentId = host?.kind === 'runtime' ? host.environmentId : null
  const environment = useAppStoreKey('runtimeEnvironments', (value) =>
    value.find((e) => e.id === environmentId)
  )
  const entry = useRuntimeHostStatusSelector(environmentId, (e) => e)
  const connection = runtimeHostConnectionStateForEntry(entry)
  const disconnected =
    !!environmentId &&
    (!environment ||
      (!!entry && connection !== 'connected' && connection !== 'workspace-window-closed'))
  const generation = useProviderRuntimeSessionGeneration()
  const [attempt, setAttempt] = useState(0)
  const key = JSON.stringify([
    project?.key,
    query,
    generation,
    disconnected,
    connection,
    environment?.pairingRevision ?? environment?.createdAt,
    entry?.connectionGeneration,
    entry?.hostContactEpoch
  ])
  const request = useMemo(() => ({ key, project, attempt }), [key, project, attempt])
  const manual = useRef<{ key: string; attempt: number } | null>(null)
  const [answer, setAnswer] = useState<{
    request: typeof request
    result: GongfengRepositoryResult<T>
  } | null>(null)
  const readLatest = useEffectEvent(read)

  useEffect(() => {
    const wakeWslDistro =
      manual.current?.key === request.key && manual.current.attempt === request.attempt
    manual.current = null
    if (!request.project || disconnected) {
      return
    }
    let current = true
    void readLatest(request.project, wakeWslDistro)
      .catch(() => gongfengFailure('unavailable'))
      .then((result) => {
        if (current) {
          setAnswer({ request, result })
        }
      })
    return () => {
      current = false
    }
  }, [request, disconnected])

  const result: GongfengRepositoryResult<T> | null = disconnected
    ? gongfengFailure('disconnected')
    : answer?.request === request
      ? answer.result
      : null
  return {
    result,
    refresh: () => {
      manual.current = { key, attempt: attempt + 1 }
      setAttempt(attempt + 1)
    }
  }
}
