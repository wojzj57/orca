import { useState } from 'react'
import { CnbScopeAccountCard } from '@/components/integrations/source-control/cnb-integration-card'
import { useCnbAccountScopeSelection } from '@/components/integrations/source-control/cnb-account-scope-options'
import { IntegrationCardPresentationProvider } from '@/components/integrations/presentation/integration-card-presentation'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsRow } from '../../form-controls/SettingsFormControls'
import { CNB_ACCOUNT_ENVIRONMENTS_SETTINGS_TARGET_ID } from '../../navigation/settings-navigation-types'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { SettingsGroupDisclosure } from '../../section-layout/SettingsGroupDisclosure'

export function CnbAccountEnvironmentsSection({ allowLocal }: { allowLocal: boolean }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <SettingsGroup>
      <SettingsGroupDisclosure
        open={open}
        onOpenChange={setOpen}
        flush
        label={t('auto.components.settings.cnbAccountEnvironments.title', 'CNB accounts')}
        summary={t(
          'auto.components.settings.cnbAccountEnvironments.description',
          'Each environment keeps its own CNB CLI login. Select a paired server to see its WSL distributions.'
        )}
      >
        <div data-settings-section={CNB_ACCOUNT_ENVIRONMENTS_SETTINGS_TARGET_ID}>
          {open ? <CnbAccountEnvironments allowLocal={allowLocal} /> : null}
        </div>
      </SettingsGroupDisclosure>
    </SettingsGroup>
  )
}

function CnbAccountEnvironments({ allowLocal }: { allowLocal: boolean }) {
  const t = useTranslate()
  const { options, selected, selectScope } = useCnbAccountScopeSelection(t, allowLocal)
  const scopeLabel = t(
    'auto.components.settings.cnbAccountEnvironments.scopeLabel',
    'Execution environment'
  )

  return selected ? (
    <>
      <SettingsRow
        label={scopeLabel}
        description={selected.description}
        control={
          <Select value={selected.id} onValueChange={selectScope}>
            <SelectTrigger aria-label={scopeLabel} size="sm" className="w-56 max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <div data-settings-row="" className="[&_.border-t]:border-t-0 [&>*]:-mx-4">
        <IntegrationCardPresentationProvider value="setup-guide">
          <CnbScopeAccountCard option={selected} />
        </IntegrationCardPresentationProvider>
      </div>
    </>
  ) : (
    <SettingsRow
      control={null}
      label={t(
        'auto.components.settings.RuntimeEnvironmentsPane.b07070ed3c',
        'No server connected'
      )}
    />
  )
}
