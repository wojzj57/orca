import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { CnbAccountScopeOption } from './cnb-account-scope-options'

export function CnbAccountScopeSelect({
  options,
  selected,
  onSelect
}: {
  options: readonly CnbAccountScopeOption[]
  selected: CnbAccountScopeOption
  onSelect: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('auto.components.integrations.cnb.scopeLabel', 'Account scope')
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-medium text-foreground">{label}</span>
      <Select value={selected.id} onValueChange={onSelect}>
        <SelectTrigger aria-label={label} size="sm" className="w-56 max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id} description={option.description}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
