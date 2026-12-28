import { useMemo, useState } from 'react'
import { Collapsible } from '../../ui/collapsible'
import {
  IntegrationCardShell,
  IntegrationRowOpen
} from '../../integrations/presentation/integration-card-shell'
import { GongfengIntegrationCard } from '../../integrations/source-control/gongfeng-integration-card'
import { GongfengIcon } from '../../icons/GongfengIcon'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { GongfengAccountTarget } from '../navigation/settings-navigation-types'
import { useSettingsTargetReveal } from '../section-layout/settings-target-highlight'
import {
  AzureDevOpsIntegrationCard,
  GiteaIntegrationCard
} from '../../integrations/source-control/token-source-control-integration-cards'
import { BitbucketIntegrationCard } from '../../integrations/source-control/bitbucket-integration-card'
import {
  GitHubIntegrationCard,
  GitLabIntegrationCard
} from '../../integrations/source-control/cli-source-control-integration-cards'
import { JiraIntegrationCard } from '../../integrations/task-trackers/jira-integration-card'
import { LinearIntegrationCard } from '../../integrations/task-trackers/linear-integration-card'
import { IntegrationCardPresentationProvider } from '../../integrations/presentation/integration-card-presentation'
import { usePickedPreflightCardStatuses } from '../../integrations/source-control/source-control-preflight-card-status'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useIntegrationProviderStatusRefresh } from '../../../runtime/hosts/observations/use-integration-provider-status-refresh'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { INTEGRATION_SETTING_TARGET_IDS } from './integrations-search'
import { useTranslate } from '@/i18n/use-translate'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { SettingsHostBadge, settingsHostSentenceName } from '../host-scope/SettingsHostBadge'
import { useScopeServerName } from '../../provider-accounts/use-provider-host-scope'

function ProviderRow({
  id,
  expanded,
  setExpanded,
  children
}: {
  expanded: string | null
  setExpanded: (id: string | null) => void
  id: string
  children: React.ReactNode
}): React.JSX.Element {
  const reveal = useSettingsTargetReveal<HTMLDivElement>(() => setExpanded(id))
  const open = expanded === id
  return (
    <Collapsible
      ref={reveal}
      id={id}
      open={open}
      onOpenChange={(next) => setExpanded(next ? id : null)}
      className="scroll-mt-6 @container"
    >
      <IntegrationRowOpen value={open}>{children}</IntegrationRowOpen>
    </Collapsible>
  )
}

/** Names the picked server beside the Integrations page heading. */
export function IntegrationsHostBadge({
  hostScope
}: {
  hostScope: SettingsHostScope
}): React.JSX.Element | null {
  const t = useTranslate()
  const hostName = useScopeServerName(hostScope.target)
  if (hostScope.target.kind !== 'environment') {
    return null
  }
  return (
    <SettingsHostBadge
      hostName={hostName}
      lines={[
        t(
          'components.settings.integrations.hostBadgeShowing',
          'Showing integrations from {{value0}}.',
          { value0: settingsHostSentenceName(hostName, t) }
        ),
        // A web client has no sign-ins of its own to keep.
        ...(isWebClientLocation()
          ? []
          : [
              t(
                'components.settings.integrations.hostBadgeLocalUnchanged',
                'Sign-ins on this computer are unchanged.'
              )
            ])
      ]}
    />
  )
}

function GongfengRow({
  hostScope,
  hostPicked,
  accountTarget,
  open
}: {
  hostScope: SettingsHostScope
  hostPicked: boolean
  accountTarget?: GongfengAccountTarget
  open: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hasRepo = useAppStoreKey('activeRepoId', Boolean)
  const hasWorkspace = useAppStoreKey('activeWorktreeId', Boolean)
  const available = useAppStoreKey('repos', (repos) => {
    if (!accountTarget) {
      return hostScope.available
    }
    if (accountTarget.repoId === undefined && accountTarget.repoPath === undefined) {
      return !!accountTarget.scope
    }
    return (
      repos.filter(
        (repo) =>
          repo.id === accountTarget.repoId &&
          repo.path === accountTarget.repoPath &&
          getRepoExecutionHostId(repo) === accountTarget.hostId
      ).length === 1
    )
  })
  // Mounting the desktop card reads the CLI account, even inside a collapsed row.
  if (open && (isWebClientLocation() || available)) {
    return (
      <GongfengIntegrationCard
        accountTarget={accountTarget}
        settingsHostScope={hostPicked || (!hasRepo && !hasWorkspace) ? hostScope.target : undefined}
      />
    )
  }
  return (
    <IntegrationCardShell
      icon={<GongfengIcon className="size-5" />}
      name={t('gongfengIntegration.name', 'Gongfeng')}
      description={t(
        'gongfengIntegration.description',
        'Issues, merge requests, and checks on git.woa.com via the Gongfeng CLI.'
      )}
      statusLabel={
        isWebClientLocation()
          ? t('gongfengIntegration.desktopOnly', 'Desktop only')
          : available
            ? t('gongfengIntegration.scopeLabel', 'Account scope')
            : t('gongfengIntegration.scopeUnavailable', 'Environment unavailable')
      }
      statusTone="neutral"
    />
  )
}

export function IntegrationsPane({
  hostScope,
  gongfengHostPicked = false,
  gongfengAccount
}: {
  /** The host the Settings Host menu names; the cards that follow it read and change that host. */
  hostScope: SettingsHostScope
  gongfengHostPicked?: boolean
  gongfengAccount?: GongfengAccountTarget
}): React.JSX.Element {
  // Returning to a previous account must not revive its expanded row or trigger a read.
  const gongfengVisit = useMemo(
    () => ({ target: hostScope.target, hostPicked: gongfengHostPicked, account: gongfengAccount }),
    [hostScope.target, gongfengHostPicked, gongfengAccount]
  )
  const [expanded, setExpanded] = useState<string | typeof gongfengVisit | null>(null)
  const directory = { expanded: typeof expanded === 'string' ? expanded : null, setExpanded }
  const t = useTranslate()
  const reviewHostScope = isWebClientLocation() ? undefined : hostScope
  const usesStorePreflight = useIntegrationProviderStatusRefresh(hostScope, reviewHostScope)
  const pickedPreflight = usePickedPreflightCardStatuses(
    usesStorePreflight ? undefined : reviewHostScope
  )
  const reviewCardProps = { hostScope: reviewHostScope, pickedPreflight }
  const gongfengId = INTEGRATION_SETTING_TARGET_IDS.gongfeng
  const gongfengOpen = expanded === gongfengVisit

  return (
    <IntegrationCardPresentationProvider value="setup-guide">
      <div className="space-y-10">
        <SettingsGroup
          title={t('auto.components.settings.IntegrationsPane.298c65ecac', 'Review providers')}
          description={t(
            'auto.components.settings.IntegrationsPane.1683acbac4',
            'Connect hosts for pull and merge requests, checks and reviews.'
          )}
        >
          <ProviderRow {...directory} id={INTEGRATION_SETTING_TARGET_IDS.github}>
            <GitHubIntegrationCard {...reviewCardProps} />
          </ProviderRow>
          <ProviderRow {...directory} id={INTEGRATION_SETTING_TARGET_IDS.gitlab}>
            <GitLabIntegrationCard {...reviewCardProps} />
          </ProviderRow>
          <ProviderRow
            id={gongfengId}
            expanded={gongfengOpen ? gongfengId : null}
            setExpanded={(id) => setExpanded(id ? gongfengVisit : null)}
          >
            <GongfengRow
              hostScope={hostScope}
              hostPicked={gongfengHostPicked}
              accountTarget={gongfengAccount}
              open={gongfengOpen}
            />
          </ProviderRow>
          <ProviderRow {...directory} id={INTEGRATION_SETTING_TARGET_IDS.bitbucket}>
            <BitbucketIntegrationCard {...reviewCardProps} />
          </ProviderRow>
          <ProviderRow {...directory} id={INTEGRATION_SETTING_TARGET_IDS.azuredevops}>
            <AzureDevOpsIntegrationCard {...reviewCardProps} />
          </ProviderRow>
          <ProviderRow {...directory} id={INTEGRATION_SETTING_TARGET_IDS.gitea}>
            <GiteaIntegrationCard {...reviewCardProps} />
          </ProviderRow>
        </SettingsGroup>

        <SettingsGroup
          title={t('auto.components.settings.IntegrationsPane.70e885705b', 'Task providers')}
          description={t(
            'auto.components.settings.IntegrationsPane.3ba07f933b',
            'Browse tasks and start workspaces with linked issue details.'
          )}
        >
          <ProviderRow {...directory} id={INTEGRATION_SETTING_TARGET_IDS.linear}>
            <LinearIntegrationCard hostScope={hostScope} />
          </ProviderRow>
          <ProviderRow {...directory} id={INTEGRATION_SETTING_TARGET_IDS.jira}>
            <JiraIntegrationCard hostScope={hostScope} />
          </ProviderRow>
        </SettingsGroup>
      </div>
    </IntegrationCardPresentationProvider>
  )
}
