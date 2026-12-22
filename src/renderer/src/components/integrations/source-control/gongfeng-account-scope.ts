import { useMemo } from 'react'
import { useShallow } from '@/store/shallow'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { useTranslate } from '@/i18n/use-translate'
import {
  isRuntimeHostKnownUnreachable,
  runtimeHostConnectionStateForEntry
} from '@/runtime/hosts/connections/runtime-host-connection-state'
import { translateLocalExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { runtimeRpcTargetForAuthorityKey } from '@/runtime/rpc/targets/runtime-client-target'
import { useWslHostServerFilesMissing } from '@/runtime/hosts/wsl/use-wsl-hosts-enabled'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  getLocalExecutionHostLabel,
  parseRoutableExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type {
  GongfengErrorCode,
  GongfengScope
} from '../../../../../shared/gongfeng/gongfeng-contracts'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isWslHostRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { runtimeCompatibility } from '../../../../../shared/execution-host/runtime-execution-host-health'
import { getProviderAccountScope } from '../../provider-accounts/provider-account-scope'
import type { GongfengAccountTarget } from '../../settings/navigation/settings-navigation-types'
import { useGongfengConnection } from './gongfeng-connection'
import { selectGongfengTarget } from './gongfeng-integration-target'

export function useGongfengAccountScope(
  accountTarget?: GongfengAccountTarget,
  settingsHostScope?: RuntimeClientTarget
) {
  const t = useTranslate()
  const wslHostServerFilesMissing = useWslHostServerFilesMissing()
  const selected = useAppStore(
    useShallow((state) => selectGongfengTarget(state, accountTarget, settingsHostScope))
  )
  const parsedHost = parseRoutableExecutionHostId(selected.hostId)
  const environmentId = parsedHost?.kind === 'runtime' ? parsedHost.environmentId : null
  const environments = useAppStoreKey('runtimeEnvironments')
  const statuses = useAppStoreKey('runtimeStatusByEnvironmentId')
  const entry = environmentId ? statuses.get(environmentId) : undefined
  const environment = environments.find((candidate) => candidate.id === environmentId)
  const disconnected =
    entry?.snapshot?.transport === 'disconnected' || isRuntimeHostKnownUnreachable(entry?.snapshot)
  const reconnecting = runtimeHostConnectionStateForEntry(entry) === 'reconnecting'
  const peerKey = `${environment?.pairingRevision ?? environment?.createdAt}:${entry?.connectionGeneration}:${entry?.hostContactEpoch}:${entry?.snapshot?.pairingRevision}:${entry?.snapshot?.transport}`
  const directScope: GongfengScope | undefined =
    selected.kind === 'resolved'
      ? selected.scopeKind === 'wsl'
        ? { kind: 'wsl', distro: selected.distro }
        : { kind: 'native' }
      : undefined
  const routableHostId = parsedHost?.id
  const target = useMemo(
    () => (routableHostId ? runtimeRpcTargetForAuthorityKey(routableHostId) : null),
    [routableHostId]
  )
  const error: GongfengErrorCode | null =
    !parsedHost || parsedHost.kind === 'ssh' || !target || (environmentId && !environment)
      ? 'unsupported-scope'
      : environment && isWslHostRuntimeEnvironment(environment) && wslHostServerFilesMissing
        ? 'unsupported-scope'
        : entry?.snapshot?.blockedReason === 'incompatible' ||
            runtimeCompatibility(entry?.status)?.kind === 'blocked'
          ? 'unsupported-runtime'
          : disconnected || reconnecting
            ? 'disconnected'
            : selected.kind === 'unavailable'
              ? 'unsupported-scope'
              : null
  const { result, refresh } = useGongfengConnection({
    target,
    distro: directScope?.kind === 'wsl' ? directScope.distro : null,
    repoId: selected.kind === 'project' ? selected.repo.id : undefined,
    worktreeId: selected.kind === 'project' ? selected.worktreeId : undefined,
    peer: JSON.stringify([selected.hostId, peerKey]),
    error,
    visit: accountTarget
  })
  const scope = (result?.ok ? result.value.scope : result?.scope) ?? directScope
  const serverLabel =
    target?.kind === 'environment'
      ? getProviderAccountScope(target, environment?.name ?? null, t).label
      : null
  const distroLabel =
    scope?.kind === 'wsl'
      ? t('gongfengIntegration.scopeWsl', 'WSL: {{distro}}', { distro: scope.distro })
      : null
  const label =
    selected.kind === 'unavailable' && (!parsedHost || parsedHost.kind === 'ssh')
      ? t('gongfengIntegration.scopeUnavailable', 'Environment unavailable')
      : serverLabel && distroLabel
        ? `${serverLabel} · ${distroLabel}`
        : (serverLabel ??
          distroLabel ??
          translateLocalExecutionHostLabel(getLocalExecutionHostLabel(), t))
  const description =
    selected.kind === 'unavailable'
      ? t(
          'gongfengIntegration.selectScope',
          'Open Remote Servers to inspect this account scope, then re-check.'
        )
      : scope?.kind === 'wsl'
        ? t(
            'gongfengIntegration.scopeWslDescription',
            'The Gongfeng CLI runs as this distribution’s Linux user.'
          )
        : target?.kind === 'environment'
          ? t(
              'gongfengIntegration.scopeServerDescription',
              'The Gongfeng CLI runs as this server’s execution user.'
            )
          : t(
              'gongfengIntegration.scopeNativeDescription',
              'The Gongfeng CLI runs as this computer’s current OS user.'
            )
  return {
    target,
    result,
    refresh,
    display: { label, description },
    platform:
      scope?.kind === 'wsl'
        ? 'linux'
        : target?.kind === 'local'
          ? getRendererAppPlatform()
          : entry?.status?.hostPlatform
  }
}
