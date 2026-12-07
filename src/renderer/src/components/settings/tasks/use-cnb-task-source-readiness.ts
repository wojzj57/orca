import { useCallback, useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import {
  cnbScopeRpcErrorCode,
  getCnbScopeStatus
} from '@/runtime/repository-cnb/cnb-global-account-client'
import { connectRuntimeEnvironmentAndRecordStatus } from '@/components/status-bar/host-connections/runtime-environment-explicit-connect'
import type { CnbAccountScopeOption } from '../../integrations/source-control/cnb-account-scope-options'
import type { CnbScopeStatusState } from '../../../../../shared/cnb/contracts/cnb-global-account'
import type { CnbErrorCode } from '../../../../../shared/cnb/identity/cnb-error-codes'

type CnbRead = { key: string; state: CnbScopeStatusState; error?: CnbErrorCode }

export function useCnbTaskSourceReadiness(option: CnbAccountScopeOption | null) {
  const scope = option?.scope
  const unavailable = option?.unavailable === true
  const environmentId = scope?.target.kind === 'environment' ? scope.target.environmentId : null
  const [attempt, setAttempt] = useState(0)
  const [read, setRead] = useState<CnbRead | null>(null)
  const key = JSON.stringify([option?.id, option?.contactEpoch, unavailable, attempt])

  useEffect(() => {
    if (!scope || unavailable) {
      return
    }
    const controller = new AbortController()
    void getCnbScopeStatus(scope, controller.signal, attempt > 0).then(
      (status) => {
        if (!controller.signal.aborted) {
          setRead({ key, state: status.state, error: status.error })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setRead({ key, state: 'query-failed', error: cnbScopeRpcErrorCode(scope, error) })
        }
      }
    )
    return () => controller.abort()
  }, [scope, unavailable, attempt, key])

  const readHostStatuses = useAppStore((state) => state.readRuntimeHostStatusSnapshots)
  const retry = useCallback(async (): Promise<void> => {
    setAttempt((value) => value + 1)
    if (unavailable && environmentId) {
      await connectRuntimeEnvironmentAndRecordStatus(environmentId, 5_000)
      await readHostStatuses()
    }
  }, [environmentId, readHostStatuses, unavailable])

  const currentRead = read?.key === key ? read : null
  const error = unavailable ? 'cnb_target_unavailable' : currentRead?.error
  const state = unavailable ? 'cli-unavailable' : (currentRead?.state ?? 'checking')
  return { scopeLabel: option?.label, state: option ? state : null, error, retry } as const
}
