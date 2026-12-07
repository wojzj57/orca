import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { GongfengIcon } from '@/components/icons/GongfengIcon'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/index'
import { connectRuntimeEnvironmentAndRecordStatus } from '@/components/status-bar/host-connections/runtime-environment-explicit-connect'
import { ProviderHostScopeControl } from '../../provider-accounts/ProviderHostScopeControl'
import {
  IntegrationCardDetails,
  IntegrationCardShell
} from '../presentation/integration-card-shell'
import { useIntegrationSubordinateRowClass } from '../presentation/integration-card-presentation'
import { useGongfengAccountScope } from './gongfeng-account-scope'
import { gongfengConnectionError } from './gongfeng-integration-status'
import { GongfengLoginCommand } from './gongfeng-login-command'
import type { GongfengAccountTarget } from '../../settings/navigation/settings-navigation-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const GONGFENG_CLI_URL = 'https://github.com/studyzy/gongfeng-cli/releases'
const GONGFENG_HELP_URL = 'https://github.com/studyzy/gongfeng-cli'

type CardProps = {
  accountTarget?: GongfengAccountTarget
  settingsHostScope?: RuntimeClientTarget
}

export function GongfengIntegrationCard({
  accountTarget,
  settingsHostScope
}: CardProps): React.JSX.Element {
  const t = useTranslate()
  if (isWebClientLocation()) {
    return (
      <IntegrationCardShell
        icon={<GongfengIcon className="size-5" />}
        name={t('gongfengIntegration.name', 'Gongfeng')}
        description={t(
          'gongfengIntegration.desktop',
          'Open Integrations in Orca desktop to check a Gongfeng CLI account.'
        )}
        statusLabel={t('gongfengIntegration.desktopOnly', 'Desktop only')}
        statusTone="neutral"
      />
    )
  }
  return <GongfengDesktopCard accountTarget={accountTarget} settingsHostScope={settingsHostScope} />
}

function GongfengDesktopCard({ accountTarget, settingsHostScope }: CardProps): React.JSX.Element {
  const t = useTranslate()
  const scope = useGongfengAccountScope(accountTarget, settingsHostScope)
  const subordinateRowClass = useIntegrationSubordinateRowClass('text-xs')
  const readHostStatuses = useAppStore((state) => state.readRuntimeHostStatusSnapshots)
  const [reconnecting, setReconnecting] = useState(false)
  const currentResult = reconnecting ? null : scope.result
  const error = currentResult?.ok === false ? currentResult.error : null
  const problem = error ? gongfengConnectionError(error, t) : null
  const account = currentResult?.ok ? currentResult.value.status : null
  const statusChecking = !currentResult
  const recheck = async (): Promise<void> => {
    if (error === 'disconnected' && scope.target?.kind === 'environment') {
      setReconnecting(true)
      await connectRuntimeEnvironmentAndRecordStatus(scope.target.environmentId, 5_000)
        .then(() => readHostStatuses())
        .then(() => scope.refresh(false))
        .finally(() => setReconnecting(false))
      return
    }
    scope.refresh()
  }

  return (
    <IntegrationCardShell
      icon={<GongfengIcon className="size-5" />}
      name={t('gongfengIntegration.name', 'Gongfeng')}
      description={t(
        'gongfengIntegration.description',
        'Issues, merge requests, and checks on git.woa.com via the Gongfeng CLI.'
      )}
      checking={statusChecking}
      statusTone={account ? 'connected' : problem ? 'attention' : 'neutral'}
      statusLabel={
        account
          ? t(
              'auto.components.settings.cli.source.control.integration.cards.statusConnected',
              'Connected'
            )
          : (problem?.label ?? t('gongfengIntegration.checking', 'Checking connection…'))
      }
    >
      <IntegrationCardDetails>
        <ProviderHostScopeControl
          labelPrefix={t('gongfengIntegration.scopeLabel', 'Account scope')}
          scope={scope.display}
          className={subordinateRowClass}
        />
        <p role="status" className="wrap-anywhere text-xs text-muted-foreground">
          {account
            ? t(
                'gongfengIntegration.identity',
                'Gongfeng account: {{account}} · OS user: {{user}} · CLI {{version}}',
                { account: account.username, user: account.osUser, version: account.version }
              )
            : (problem?.detail ?? t('gongfengIntegration.checking', 'Checking connection…'))}
        </p>
        {error === 'signed-out' ? (
          <GongfengLoginCommand windows={scope.platform === 'win32'} />
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {error === 'cli-missing' || error === 'cli-incompatible' ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(event) => openAppHttpLink(GONGFENG_CLI_URL, { event })}
            >
              <ExternalLink className="size-3.5" />
              {t('gongfengIntegration.releases', 'Get Gongfeng CLI')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={(event) => openAppHttpLink(GONGFENG_HELP_URL, { event })}
          >
            <ExternalLink className="size-3.5" />
            {t('gongfengIntegration.learnMore', 'Learn more')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void recheck()}
            disabled={statusChecking}
            aria-busy={statusChecking}
          >
            {error === 'disconnected'
              ? t('gongfengIntegration.reconnectAction', 'Reconnect')
              : t('gongfengIntegration.recheck', 'Re-check')}
          </Button>
        </div>
      </IntegrationCardDetails>
    </IntegrationCardShell>
  )
}
