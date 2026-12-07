import { CnbIcon } from '@/components/icons/CnbIcon'
import { useTranslate } from '@/i18n/use-translate'
import { IntegrationCardShell } from '../presentation/integration-card-shell'

export function CnbCardShell(
  props: Omit<React.ComponentProps<typeof IntegrationCardShell>, 'icon' | 'name' | 'description'>
): React.JSX.Element {
  const t = useTranslate()
  return (
    <IntegrationCardShell
      {...props}
      icon={<CnbIcon className="size-5" />}
      name="CNB"
      description={
        <>
          {t(
            'auto.components.integrations.cnb.descriptionPrefix',
            'Issues, pull requests, checks, and Git for'
          )}{' '}
          <span className="font-mono text-[11px]">
            {t('auto.components.settings.integrations.search.cnbCool', 'cnb.cool')}
          </span>{' '}
          {t('auto.components.integrations.cnb.descriptionSuffix', 'via the official')}{' '}
          <span className="font-mono text-[11px]">
            {t('auto.components.settings.integrations.search.cnb', 'cnb')}
          </span>{' '}
          {t('auto.components.integrations.cnb.descriptionCli', 'CLI.')}
        </>
      }
    />
  )
}
