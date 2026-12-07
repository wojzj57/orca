import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { GongfengScope } from '../../../../../shared/gongfeng/gongfeng-contracts'
import { GongfengStatusParams } from '../../../../../shared/rpc-contract/source-control/gongfeng-params'
import { INTEGRATION_SETTING_TARGET_IDS } from './integrations-search'

export function openGongfengIntegration(
  hostId?: ExecutionHostId,
  scope?: GongfengScope,
  source?: { repoId: string; repoPath: string }
): void {
  const store = useAppStore.getState()
  const reported = scope && GongfengStatusParams.safeParse({ scope })
  store.openSettingsTarget({
    pane: 'integrations',
    repoId: null,
    sectionId: INTEGRATION_SETTING_TARGET_IDS.gongfeng,
    gongfengAccount: hostId
      ? { hostId, ...(reported?.success && reported.data), ...source }
      : undefined
  })
  store.openSettingsPage()
}
