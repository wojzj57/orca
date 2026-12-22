import { useCallback, useState } from 'react'
import type { SettingsNavigationTarget } from '@/components/settings/navigation/settings-navigation-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

/** An account deep link lasts only for this Settings visit. */
export function useSettingsHostNavigation(target: SettingsNavigationTarget | null) {
  const [visit, setVisit] = useState<{
    choice: RuntimeClientTarget | null
    nativeAccounts: boolean
    gongfengAccount?: SettingsNavigationTarget['gongfengAccount']
  }>({ choice: null, nativeAccounts: false })
  const consumeSettingsNavigation = useCallback((next: SettingsNavigationTarget) => {
    setVisit((previous) => ({
      choice: next.hostScope ?? previous.choice,
      gongfengAccount: next.gongfengAccount,
      nativeAccounts: next.pane === 'accounts' && next.intent === 'native-accounts'
    }))
  }, [])
  const releaseAccountNavigation = useCallback(() => {
    // An earlier location write cannot clear a later scoped visit.
    setVisit((previous) =>
      previous === visit ? { choice: previous.choice, nativeAccounts: false } : previous
    )
  }, [visit])
  const setSettingsHostChoice = useCallback((choice: RuntimeClientTarget) => {
    setVisit({ choice, nativeAccounts: false })
  }, [])
  // Pending navigation owns the first frame, before its effect clears the target.
  return {
    settingsHostChoice: target?.hostScope ?? visit.choice,
    gongfengAccount: target ? target.gongfengAccount : visit.gongfengAccount,
    nativeAccounts: target
      ? target.pane === 'accounts' && target.intent === 'native-accounts'
      : visit.nativeAccounts,
    consumeSettingsNavigation,
    releaseAccountNavigation,
    releaseNativeAccounts: releaseAccountNavigation,
    setSettingsHostChoice
  }
}
