import { useMemo, useState } from 'react'
import { Github, Gitlab } from 'lucide-react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

import {
  type TaskProvider,
  TASK_PROVIDERS,
  normalizeVisibleTaskProviders,
  resolveVisibleTaskProvider
} from '../../../../../shared/work-items/task-providers'
import { CnbIcon } from '@/components/icons/CnbIcon'
import { GongfengIcon } from '@/components/icons/GongfengIcon'
import { JiraIcon } from '@/components/icons/JiraIcon'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/index'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { CodeHostSetupSteps } from './TaskSourceCodeHostSetup'
import { JiraSetupSteps } from './TaskSourceJiraSetup'
import { TaskSourceLinearSetup } from './TaskSourceLinearSetup'
import { TaskSourceProviderCard } from './TaskSourceProviderCard'
import {
  getStalledVisibleTaskProviders,
  resolveStickyAutoExpandedTaskProvider
} from './task-source-setup-state'
import {
  JIRA_INTEGRATION_SECTION_ID,
  LINEAR_INTEGRATION_SECTION_ID
} from '../../integrations/task-trackers/task-provider-integration-section-ids'
import { INTEGRATION_SETTING_TARGET_IDS } from '../integrations/integrations-search'
import { getTasksPaneSearchKeywords } from './tasks-search'
import { useIntegrationProviderStatusRefresh } from '../../../runtime/hosts/observations/use-integration-provider-status-refresh'
import { useTaskSourceProviderReadiness } from './use-task-source-provider-readiness'
import { useCnbTaskSourceReadiness } from './use-cnb-task-source-readiness'
import { cnbStatusDetail } from '../../integrations/source-control/cnb-integration-card-copy'
import { useCnbAccountScopeSelection } from '../../integrations/source-control/cnb-account-scope-options'
import { CnbAccountScopeSelect } from '../../integrations/source-control/cnb-account-scope-select'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { openGongfengIntegration } from '../integrations/gongfeng-integration-navigation'
import { useActiveRepo } from '@/store/repos/use-repository-catalog'
import { getGongfengProject } from '@/runtime/repository-gongfeng/gongfeng-client'
import { getGongfengTaskProject } from '../../task-page/gongfeng/gongfeng-task-project'
import { useGongfengTaskRead } from '../../task-page/gongfeng/use-gongfeng-task-read'

type TasksPaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

const PROVIDER_META: Record<
  TaskProvider,
  {
    label: string
    description: string
    Icon: (props: { className?: string }) => React.JSX.Element
  }
> = {
  gongfeng: {
    get label() {
      return translate('gongfengTasks.name', 'Gongfeng')
    },
    get description() {
      return translate(
        'gongfengTasks.description',
        'Browse issues and merge requests using the CLI account on each project’s host.'
      )
    },
    Icon: GongfengIcon
  },
  github: {
    get label() {
      return translate('auto.components.settings.TasksPane.e14063e727', 'GitHub')
    },
    get description() {
      return translate(
        'auto.components.settings.TasksPane.githubDescription',
        'Browse GitHub issues and start workspaces from them.'
      )
    },
    Icon: ({ className }) => <Github className={className} />
  },
  gitlab: {
    get label() {
      return translate('auto.components.settings.TasksPane.7c5d7fdc20', 'GitLab')
    },
    get description() {
      return translate(
        'auto.components.settings.TasksPane.gitlabDescription',
        'Browse GitLab issues and start workspaces from them.'
      )
    },
    Icon: ({ className }) => <Gitlab className={className} />
  },
  linear: {
    get label() {
      return translate('auto.components.settings.TasksPane.09ae2d7c51', 'Linear')
    },
    get description() {
      return translate(
        'auto.components.settings.TasksPane.linearDescription',
        'Connect Linear, install the agent skill, and show it in Tasks.'
      )
    },
    Icon: ({ className }) => <LinearIcon className={className} />
  },
  jira: {
    get label() {
      return translate('auto.components.settings.TasksPane.6b23a34f6d', 'Jira')
    },
    get description() {
      return translate(
        'auto.components.settings.TasksPane.jiraDescription',
        'Connect Jira Cloud or self-hosted Jira and show it in Tasks.'
      )
    },
    Icon: ({ className }) => <JiraIcon className={className} />
  },
  cnb: {
    get label() {
      return translate('auto.components.settings.TasksPane.cnbLabel', 'CNB')
    },
    get description() {
      return translate(
        'auto.components.taskPage.cnb.noRepositoryDetail',
        'Select a CNB repository to browse issues and pull requests.'
      )
    },
    Icon: CnbIcon
  }
}

export function TasksPane({ settings, updateSettings }: TasksPaneProps): React.JSX.Element {
  const t = useTranslate()
  const visibleProviders = normalizeVisibleTaskProviders(settings.visibleTaskProviders)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const checkJiraConnection = useAppStore((s) => s.checkJiraConnection)
  const refreshPreflightStatus = useAppStore((s) => s.refreshPreflightStatus)
  const activeRepo = useActiveRepo()
  const project = useMemo(() => {
    const candidate = activeRepo && getGongfengTaskProject(activeRepo)
    return candidate?.recognized ? candidate : null
  }, [activeRepo])
  const gongfeng = useGongfengTaskRead(project, 'project', (p, wakeWslDistro) =>
    getGongfengProject(p.selector, wakeWslDistro)
  )
  const cnbScope = useCnbAccountScopeSelection(t)
  const cnb = useCnbTaskSourceReadiness(cnbScope.selected ?? null)
  const readinessByProvider = useTaskSourceProviderReadiness(
    visibleProviders,
    project,
    gongfeng.result,
    cnb.state
  )
  useIntegrationProviderStatusRefresh()

  // Warn only about started-then-stalled setup; untouched providers are the default.
  const stalledVisible = getStalledVisibleTaskProviders(TASK_PROVIDERS, readinessByProvider)
  // Claim sticky expansion through render state before passive effects; rechecks must preserve open install terminals without impure ref writes.
  const [previousAutoExpanded, setPreviousAutoExpanded] = useState<TaskProvider | null>(null)
  const autoExpandedProvider = resolveStickyAutoExpandedTaskProvider({
    providers: TASK_PROVIDERS,
    readinessByProvider,
    previousAutoExpanded
  })
  if (autoExpandedProvider !== null && previousAutoExpanded === null) {
    setPreviousAutoExpanded(autoExpandedProvider)
  }

  const toggleProvider = (provider: TaskProvider): void => {
    const isVisible = visibleProviders.includes(provider)
    if (isVisible && visibleProviders.length === 1) {
      return
    }

    const nextProviders = isVisible
      ? visibleProviders.filter((entry) => entry !== provider)
      : TASK_PROVIDERS.filter((entry) => entry === provider || visibleProviders.includes(entry))

    updateSettings({
      visibleTaskProviders: nextProviders,
      defaultTaskSource: resolveVisibleTaskProvider(settings.defaultTaskSource, nextProviders)
    })
  }

  const openIntegrations = (sectionId?: string): void => {
    openSettingsPage()
    openSettingsTarget({
      pane: 'integrations',
      repoId: null,
      ...(sectionId ? { sectionId } : {})
    })
  }

  return (
    <SettingsGroup
      title={t('auto.components.settings.TasksPane.setupTitle', 'Task management setup')}
      description={t(
        'auto.components.settings.TasksPane.setupDescription',
        'Finish connect + visibility for each provider in one place. Linear also needs the agent skill so coding agents can read and update tickets. At least one provider must stay visible.'
      )}
    >
      {stalledVisible.length > 0 ? (
        <div className="my-4 rounded-xl border border-status-warning-border bg-status-warning-background px-3.5 py-3 text-xs text-muted-foreground">
          <p className="font-medium text-amber-800 dark:text-amber-200">
            {t(
              'auto.components.settings.TasksPane.incompleteBannerTitle',
              'Some visible providers still need setup'
            )}
          </p>
          <p className="mt-1">
            {stalledVisible.includes('linear')
              ? t(
                  'auto.components.settings.TasksPane.incompleteBannerBodyWithLinear',
                  'Hide providers you do not use, or expand a card and finish its steps. For Linear: API access, the agent skill, and Show in Tasks.'
                )
              : t(
                  'auto.components.settings.TasksPane.incompleteBannerBody',
                  'Hide providers you do not use, or expand a card and finish its steps.'
                )}
          </p>
        </div>
      ) : null}

      <SearchableSetting
        title={t('auto.components.settings.TasksPane.30255b39dc', 'Task providers')}
        description={t(
          'auto.components.settings.TasksPane.providersDescription',
          'Each card walks through connection (and skill, for Linear) plus whether it appears in Tasks.'
        )}
        keywords={getTasksPaneSearchKeywords()}
        className="divide-y divide-border"
      >
        {TASK_PROVIDERS.map((provider) => {
          const meta = PROVIDER_META[provider]
          const readiness = readinessByProvider[provider]
          const Icon = meta.Icon
          const visible = readiness.visible
          const canHide = visibleProviders.length > 1

          return (
            <TaskSourceProviderCard
              key={provider}
              icon={<Icon className="size-4" />}
              name={meta.label}
              description={provider === 'cnb' && cnb.scopeLabel ? cnb.scopeLabel : meta.description}
              readiness={readiness}
              visible={visible}
              canHide={canHide}
              defaultExpanded={autoExpandedProvider === provider}
              onToggleVisible={() => toggleProvider(provider)}
            >
              {provider === 'linear' ? (
                <TaskSourceLinearSetup
                  connected={readiness.connected}
                  checking={readiness.checking}
                  visible={visible}
                  canHide={canHide}
                  onToggleVisible={() => toggleProvider('linear')}
                  onOpenIntegrations={() => openIntegrations(LINEAR_INTEGRATION_SECTION_ID)}
                />
              ) : provider === 'cnb' ? (
                <>
                  {cnbScope.selected ? (
                    <div className="py-2">
                      <CnbAccountScopeSelect
                        options={cnbScope.options}
                        selected={cnbScope.selected}
                        onSelect={cnbScope.selectScope}
                      />
                    </div>
                  ) : null}
                  <CodeHostSetupSteps
                    providerLabel={meta.label}
                    connected={readiness.connected}
                    checking={readiness.checking}
                    unavailable={readiness.unavailable}
                    scopeRequired={readiness.scopeRequired}
                    connectionScope={
                      cnb.scopeLabel ??
                      t('auto.components.integrations.cnb.scopeLabel', 'Account scope')
                    }
                    connectionDetail={
                      cnb.state
                        ? cnbStatusDetail(cnb.state, t, cnb.error)
                        : t(
                            'auto.components.settings.IntegrationsPane.298c65ecac',
                            'Review providers'
                          )
                    }
                    visible={visible}
                    canHide={canHide}
                    onToggleVisible={() => toggleProvider(provider)}
                    onOpenIntegrations={() => openIntegrations(INTEGRATION_SETTING_TARGET_IDS.cnb)}
                    onRetryConnection={() => void cnb.retry()}
                  />
                </>
              ) : provider === 'jira' ? (
                <JiraSetupSteps
                  connected={readiness.connected}
                  checking={readiness.checking}
                  visible={visible}
                  canHide={canHide}
                  onToggleVisible={() => toggleProvider('jira')}
                  onConnected={() => void checkJiraConnection()}
                  onOpenIntegrations={() => openIntegrations(JIRA_INTEGRATION_SECTION_ID)}
                />
              ) : (
                <CodeHostSetupSteps
                  providerLabel={meta.label}
                  connected={readiness.connected}
                  checking={readiness.checking}
                  unavailable={readiness.unavailable}
                  visible={visible}
                  canHide={canHide}
                  onToggleVisible={() => toggleProvider(provider)}
                  description={
                    provider === 'gongfeng'
                      ? project
                        ? t(
                            'gongfengTasks.projectAccess',
                            'Check CLI access to {{project}} on its host.',
                            {
                              project: gongfeng.result?.ok
                                ? gongfeng.result.value.path
                                : project.label
                            }
                          )
                        : t(
                            'gongfengTasks.perProjectHelp',
                            'Select a Gongfeng project to check access, or open Integrations to check a host’s CLI account.'
                          )
                      : undefined
                  }
                  onOpenIntegrations={() =>
                    provider === 'gongfeng'
                      ? openGongfengIntegration(
                          project?.hostId,
                          gongfeng.result?.scope,
                          project?.selector
                        )
                      : openIntegrations()
                  }
                  onRetryConnection={() =>
                    provider === 'gongfeng'
                      ? gongfeng.refresh()
                      : void refreshPreflightStatus({ force: true, wakeWslDistro: true })
                  }
                />
              )}
            </TaskSourceProviderCard>
          )
        })}
      </SearchableSetting>

      <p data-settings-row="" className="py-3 text-xs text-muted-foreground">
        {t(
          'auto.components.settings.TasksPane.integrationsHint',
          'Credentials for all providers also live under'
        )}{' '}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs align-baseline"
          onClick={() => openIntegrations()}
        >
          {t('auto.components.settings.TasksPane.integrationsLink', 'Integrations')}
        </Button>
        {t(
          'auto.components.settings.TasksPane.skillHint',
          '. After Linear is connected, usage examples stay under Settings → Linear.'
        )}
      </p>
    </SettingsGroup>
  )
}
