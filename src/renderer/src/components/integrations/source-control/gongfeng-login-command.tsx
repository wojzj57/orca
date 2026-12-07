import { CopyTextButton } from '../../clipboard/CopyTextButton'
import { useTranslate } from '@/i18n/use-translate'

const POWERSHELL_LOGIN =
  'gongfeng --base-url https://git.woa.com auth login --token (Read-Host -MaskInput "Gongfeng Private Token")'
const BASH_LOGIN =
  'read -rs -p "Gongfeng Private Token: " gf_pat && gongfeng --base-url https://git.woa.com auth login --token "$gf_pat"; unset gf_pat'

export function GongfengLoginCommand({ windows }: { windows: boolean }): React.JSX.Element {
  const t = useTranslate()
  const command = windows ? POWERSHELL_LOGIN : BASH_LOGIN
  return (
    <div className="rounded-md border border-border bg-muted/50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">
          {windows
            ? t('gongfengIntegration.powerShell', 'PowerShell 7')
            : t('gongfengIntegration.bash', 'Bash')}
        </span>
        <CopyTextButton
          text={command}
          label={t('gongfengIntegration.copyLogin', 'Copy login command')}
        />
      </div>
      <code className="block select-text wrap-anywhere font-mono text-xs">{command}</code>
    </div>
  )
}
