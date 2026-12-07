import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { connectRuntimeEnvironmentAndRecordStatus } from '@/components/status-bar/host-connections/runtime-environment-explicit-connect'
import { IntegrationCardDetails } from '../presentation/integration-card-shell'
import { useIntegrationSubordinateRowClass } from '../presentation/integration-card-presentation'
import { cnbStatusDetail, cnbStatusLabel, cnbStatusTone } from './cnb-integration-card-copy'
import type { CnbScopeStatus } from '../../../../../shared/cnb/contracts/cnb-global-account'
import type { CnbErrorCode } from '../../../../../shared/cnb/identity/cnb-error-codes'
import {
  cnbScopeRpcErrorCode,
  getCnbScopeStatus,
  peekCnbScopeStatus,
  subscribeCnbScopeLogin
} from '@/runtime/repository-cnb/cnb-global-account-client'
import type { CnbAccountScopeOption } from './cnb-account-scope-options'
import { CnbCardShell } from './cnb-integration-card-shell'
import { ProviderHostScopeControl } from '../../provider-accounts/ProviderHostScopeControl'
import { CNB_ACCOUNT_ENVIRONMENTS_SETTINGS_TARGET_ID } from '../../settings/navigation/settings-navigation-types'
import { useCnbIntegrationScope } from './use-cnb-integration-scope'

const CNB_CLI_DOCS_URL = 'https://docs.cnb.cool/zh/develops/cnb-cli.html'

/** One CNB card: the scope it displays is the scope it checks and signs in to. */
export function CnbIntegrationCard({
  defaultRuntimeEnvironmentId
}: {
  defaultRuntimeEnvironmentId: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const { option, checking, error } = useCnbIntegrationScope(t, defaultRuntimeEnvironmentId)
  const subordinateRowClass = useIntegrationSubordinateRowClass('text-xs')
  if (option) {
    return <CnbScopeAccountCard option={option} showHostManagement />
  }
  const state = checking ? 'checking' : 'cli-unavailable'
  return (
    <CnbCardShell
      checking={checking}
      statusLabel={cnbStatusLabel(state, t)}
      statusTone={cnbStatusTone(state)}
    >
      {!checking ? (
        <IntegrationCardDetails>
          <ProviderHostScopeControl
            labelPrefix={t('auto.components.integrations.cnb.scopeLabel', 'Account scope')}
            scope={{
              label: cnbStatusLabel('cli-unavailable', t),
              description: cnbStatusDetail(state, t, error)
            }}
            className={subordinateRowClass}
            serverSectionId={CNB_ACCOUNT_ENVIRONMENTS_SETTINGS_TARGET_ID}
          />
        </IntegrationCardDetails>
      ) : null}
    </CnbCardShell>
  )
}

export function CnbScopeAccountCard({
  option,
  showHostManagement = false
}: {
  option: CnbAccountScopeOption
  showHostManagement?: boolean
}): React.JSX.Element {
  return (
    <CnbIntegrationCardForScope
      key={`${option.id}:${option.unavailable === true}:${option.contactEpoch ?? 0}`}
      option={option}
      showHostManagement={showHostManagement}
    />
  )
}

function CnbIntegrationCardForScope({
  option,
  showHostManagement
}: {
  option: CnbAccountScopeOption
  showHostManagement: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const subordinateRowClass = useIntegrationSubordinateRowClass('text-xs')
  const [status, setStatus] = useState<CnbScopeStatus | null>(() =>
    option.unavailable ? null : (peekCnbScopeStatus(option.scope) ?? null)
  )
  const [loading, setLoading] = useState(status === null)
  const [errorCode, setErrorCode] = useState<CnbErrorCode | null>(status?.error ?? null)
  const [loginPhase, setLoginPhase] = useState<'starting' | 'waiting' | null>(null)
  const [authorizationUrl, setAuthorizationUrl] = useState<string | null>(null)
  const [browserOpenFailed, setBrowserOpenFailed] = useState(false)
  const requestRef = useRef<AbortController | null>(null)
  // The keyed instance owns this target until the selection or connection changes.
  const [scope] = useState(() => option.scope)
  const loginCancelRef = useRef<(() => void) | null>(null)
  const loginGenerationRef = useRef(0)
  const authorizationOpenedRef = useRef(false)
  const readHostStatuses = useAppStore((s) => s.readRuntimeHostStatusSnapshots)

  const refresh = useCallback(
    async (force = false) => {
      if (loginCancelRef.current || requestRef.current) {
        return
      }
      if (option.unavailable) {
        setLoading(false)
        setStatus(null)
        setErrorCode('cnb_target_unavailable')
        return
      }
      const cached = force ? undefined : peekCnbScopeStatus(scope)
      if (cached) {
        setStatus(cached)
        setErrorCode(cached.error ?? null)
        setLoading(false)
        return
      }
      const controller = new AbortController()
      requestRef.current = controller
      setLoading(true)
      setErrorCode(null)
      await getCnbScopeStatus(scope, controller.signal, force)
        .then(
          (next) => {
            if (!controller.signal.aborted) {
              setStatus(next)
              setErrorCode(next.error ?? null)
            }
          },
          (cause: unknown) => {
            if (!controller.signal.aborted) {
              setStatus(null)
              setErrorCode(cnbScopeRpcErrorCode(scope, cause))
            }
          }
        )
        .finally(() => {
          if (requestRef.current === controller) {
            requestRef.current = null
            setLoading(false)
          }
        })
    },
    [scope, option.unavailable]
  )

  useEffect(() => {
    void refresh()
    return () => {
      requestRef.current?.abort()
      requestRef.current = null
      loginGenerationRef.current += 1
      loginCancelRef.current?.()
      loginCancelRef.current = null
    }
  }, [refresh])

  const openAuthorization = (url: string, generation: number): void => {
    const destination = openAppHttpLink(url, { destination: 'system' })
    if (generation === loginGenerationRef.current) {
      setBrowserOpenFailed(destination === 'none')
    }
  }

  const startLogin = (): void => {
    if (loginCancelRef.current || requestRef.current || option.unavailable) {
      return
    }
    setStatus(null)
    setErrorCode(null)
    setAuthorizationUrl(null)
    setBrowserOpenFailed(false)
    setLoginPhase('starting')
    const generation = ++loginGenerationRef.current
    authorizationOpenedRef.current = false
    let finished = false
    const finish = (): void => {
      if (finished) {
        return
      }
      finished = true
      loginGenerationRef.current += 1
      loginCancelRef.current?.()
      loginCancelRef.current = null
      setLoginPhase(null)
      setAuthorizationUrl(null)
    }
    const subscription = subscribeCnbScopeLogin(scope, {
      onEvent: (event) => {
        if (generation !== loginGenerationRef.current) {
          return
        }
        if (event.kind === 'started') {
          setLoginPhase('starting')
        } else if (event.kind === 'authorization') {
          if (authorizationOpenedRef.current) {
            return
          }
          authorizationOpenedRef.current = true
          setAuthorizationUrl(event.url)
          setLoginPhase('waiting')
          void openAuthorization(event.url, generation)
        } else if (event.kind === 'complete') {
          setStatus(event.status)
          finish()
        } else {
          setErrorCode(event.code)
          finish()
        }
      },
      onError: (code) => {
        if (generation === loginGenerationRef.current) {
          setErrorCode(code)
          finish()
        }
      }
    })
    if (finished) {
      subscription.cancel()
    } else {
      loginCancelRef.current = subscription.cancel
    }
  }

  const cancelLogin = (): void => {
    loginGenerationRef.current += 1
    loginCancelRef.current?.()
    loginCancelRef.current = null
    setLoginPhase(null)
    setAuthorizationUrl(null)
    setBrowserOpenFailed(false)
    void refresh(true)
  }

  const scopeUnavailable = option.unavailable || errorCode === 'cnb_target_unavailable'
  const needsRuntimeUpdate = errorCode === 'cnb_cli_runtime_too_old'
  const state =
    scopeUnavailable || needsRuntimeUpdate
      ? 'cli-unavailable'
      : (status?.state ?? (loading ? 'checking' : errorCode ? 'query-failed' : 'checking'))
  const connected = state === 'signed-in'
  const label = cnbStatusLabel(state, t)
  const tone = cnbStatusTone(state)
  const detail =
    connected && status?.username
      ? t('auto.components.integrations.cnb.signedInAs', 'Signed in as {{value0}}', {
          value0: status.username
        })
      : cnbStatusDetail(state, t, errorCode)
  const canSignIn =
    !scopeUnavailable && (state === 'signed-out' || errorCode === 'cnb_login_in_progress')
  const cliMissing = state === 'cli-missing' || state === 'cli-incompatible'
  const reconnect = scope.target.kind === 'environment' && scopeUnavailable

  const recheck = async (): Promise<void> => {
    if (!reconnect || scope.target.kind !== 'environment') {
      await refresh(true)
      return
    }
    if (requestRef.current || loginCancelRef.current) {
      return
    }
    const controller = new AbortController()
    requestRef.current = controller
    setLoading(true)
    await connectRuntimeEnvironmentAndRecordStatus(scope.target.environmentId, 5_000)
      .then(async (connected) => {
        if (connected) {
          await readHostStatuses()
          // A previously unavailable snapshot remounts the card and probes the original scope.
          if (!controller.signal.aborted && !option.unavailable) {
            requestRef.current = null
            await refresh(true)
          }
        }
      })
      .finally(() => {
        if (requestRef.current === controller) {
          requestRef.current = null
          setLoading(false)
        }
      })
  }

  return (
    <CnbCardShell checking={loading || state === 'checking'} statusTone={tone} statusLabel={label}>
      <IntegrationCardDetails>
        {showHostManagement ? (
          <ProviderHostScopeControl
            labelPrefix={t('auto.components.integrations.cnb.scopeLabel', 'Account scope')}
            scope={option}
            className={subordinateRowClass}
            serverSectionId={CNB_ACCOUNT_ENVIRONMENTS_SETTINGS_TARGET_ID}
          />
        ) : null}
        {loginPhase ? (
          <div className="space-y-2">
            <p role="status" className="text-xs text-muted-foreground">
              {loginPhase === 'starting'
                ? t('auto.components.integrations.cnb.starting', 'Starting CNB sign-in…')
                : browserOpenFailed
                  ? t(
                      'auto.components.integrations.cnb.browserOpenFailed',
                      'Could not open the browser. Open the authorization page to continue.'
                    )
                  : t(
                      'auto.components.integrations.cnb.waiting',
                      'Complete CNB authorization in your browser.'
                    )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {authorizationUrl ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void openAuthorization(authorizationUrl, loginGenerationRef.current)
                  }
                >
                  <ExternalLink className="size-3.5" />
                  {t(
                    'auto.components.integrations.cnb.openAuthorization',
                    'Open authorization page'
                  )}
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={cancelLogin}>
                {t('auto.components.integrations.cnb.cancel', 'Cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <p role="status" className="text-xs text-muted-foreground">
              {detail}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {cliMissing ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={(event) => openAppHttpLink(CNB_CLI_DOCS_URL, { event })}
                >
                  <ExternalLink className="size-3.5" />
                  {t('auto.components.integrations.cnb.install', 'Install CNB CLI')}
                </Button>
              ) : null}
              {canSignIn ? (
                <Button variant="outline" size="sm" disabled={loading} onClick={startLogin}>
                  {t('auto.components.integrations.cnb.signIn', 'Sign in to CNB')}
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={(event) => openAppHttpLink(`${CNB_CLI_DOCS_URL}#jian-quan`, { event })}
              >
                <ExternalLink className="size-3.5 mr-1.5" />
                {t(
                  'auto.components.settings.cli.source.control.integration.cards.8cbc39f862',
                  'Learn more'
                )}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={loading}
                aria-busy={loading}
                onClick={() => void recheck()}
              >
                {reconnect
                  ? t('auto.components.integrations.cnb.reconnect', 'Reconnect')
                  : t('auto.components.integrations.cnb.recheck', 'Re-check')}
              </Button>
            </div>
          </div>
        )}
      </IntegrationCardDetails>
    </CnbCardShell>
  )
}
