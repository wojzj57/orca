import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useMemo, useState } from 'react'
import {
  getCachedWindowsTerminalCapabilities,
  getWindowsTerminalCapabilityOwnerKey,
  useWindowsTerminalCapabilities
} from '@/runtime/hosts/capabilities/windows-terminal-capabilities'
import { getLocalExecutionHostLabel } from '../../../../../shared/execution-host/execution-host'
import { translateLocalExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import {
  cnbAccountEnvironmentId,
  type CnbAccountLocation,
  type CnbAccountScope
} from '../../../../../shared/cnb/contracts/cnb-global-account'
import type { Translate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isRuntimeHostKnownUnreachable } from '@/runtime/hosts/connections/runtime-host-connection-state'
import { cnbAccountScope } from '@/runtime/repository-cnb/cnb-global-account-client'
import type { RuntimeEnvironmentStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { getProviderAccountScope } from '../../provider-accounts/provider-account-scope'

export type CnbAccountScopeOption = {
  id: string
  label: string
  description: string
  scope: CnbAccountScope
  /** A disconnected paired host: show it as unavailable until it reconnects. */
  unavailable?: boolean
  contactEpoch?: number
}

function targetForOption(location: CnbAccountLocation): RuntimeClientTarget {
  const environmentId = cnbAccountEnvironmentId(location)
  return environmentId ? { kind: 'environment', environmentId } : { kind: 'local' }
}

function scopeOption(
  t: Translate,
  location: CnbAccountLocation,
  serverName: string | null = null,
  serverStatus?: RuntimeEnvironmentStatus
): CnbAccountScopeOption | null {
  const target = targetForOption(location)
  const scope = cnbAccountScope(target, location)
  if (!scope) {
    return null
  }
  if (location.kind === 'native') {
    return {
      id: 'native',
      label: translateLocalExecutionHostLabel(getLocalExecutionHostLabel(), t),
      description: t(
        'auto.components.integrations.cnb.scopeNativeDescription',
        'The official CLI and Git run as this computer’s current OS user.'
      ),
      scope
    }
  }
  const serverLabel =
    target.kind === 'environment' ? getProviderAccountScope(target, serverName, t).label : null
  const serverContact = {
    contactEpoch: serverStatus?.hostContactEpoch,
    unavailable:
      serverStatus?.snapshot?.transport === 'disconnected' ||
      isRuntimeHostKnownUnreachable(serverStatus?.snapshot)
  }
  if (location.kind === 'environment') {
    return {
      id: `environment:${location.environmentId}`,
      label: serverLabel ?? '',
      description: t(
        'auto.components.integrations.cnb.scopeServerDescription',
        'The CLI saves the session under this server’s own execution user.'
      ),
      scope,
      ...serverContact
    }
  }
  const distroLabel = t('auto.components.integrations.cnb.scopeWsl', 'WSL: {{value0}}', {
    value0: location.distro
  })
  return {
    id:
      location.kind === 'environment-wsl'
        ? `environment-wsl:${JSON.stringify([location.environmentId, location.distro])}`
        : `wsl:${location.distro}`,
    label: serverLabel ? `${serverLabel} · ${distroLabel}` : distroLabel,
    description: t(
      'auto.components.integrations.cnb.scopeWslDescription',
      'The CLI and Git run as this distribution’s Linux user.'
    ),
    scope,
    ...(location.kind === 'environment-wsl' ? serverContact : {})
  }
}

/** Describe the already resolved scope without probing unrelated hosts or distributions. */
export function useCnbAccountScopeOption(
  t: Translate,
  location: CnbAccountLocation | null
): CnbAccountScopeOption | null {
  const environmentId = location && cnbAccountEnvironmentId(location)
  const serverName = useAppStoreKey('runtimeEnvironments', (value) =>
    environmentId ? (value.find((server) => server.id === environmentId)?.name ?? null) : null
  )
  const serverStatus = useAppStoreKey('runtimeStatusByEnvironmentId', (value) =>
    environmentId ? value.get(environmentId) : undefined
  )
  return location ? scopeOption(t, location, serverName, serverStatus) : null
}

export function useCnbAccountScopeSelection(t: Translate, allowLocal = true) {
  const [selection, setSelection] = useState<CnbAccountScopeOption | null>(null)
  const defaultServerId = useAppStoreKey('runtimeEnvironments', (value) =>
    allowLocal ? null : (value[0]?.id ?? null)
  )
  const location = selection?.scope.location
  const paired =
    location?.kind === 'environment' || location?.kind === 'environment-wsl'
      ? location
      : defaultServerId
        ? { environmentId: defaultServerId }
        : undefined
  const options = useCnbAccountScopeOptions(t, paired, allowLocal)
  const selected = options.find((option) => option.id === selection?.id) ?? options[0]
  const selectScope = (id: string): void => {
    const option = options.find((item) => item.id === id)
    if (option) {
      setSelection(option)
    }
  }
  return { options, selected, selectScope }
}

/** All selectable scopes: this computer, its WSL distributions, and registered paired hosts. */
export function useCnbAccountScopeOptions(
  t: Translate,
  paired?: { environmentId: string; distro?: string },
  allowLocal = true
): CnbAccountScopeOption[] {
  const environments = useAppStoreKey('runtimeEnvironments')
  const capabilities = useWindowsTerminalCapabilities(allowLocal)
  const pairedId = paired?.environmentId
  const pinnedDistro = paired?.distro
  const selectedStatus = useAppStoreKey('runtimeStatusByEnvironmentId', (value) =>
    pairedId ? value.get(pairedId) : undefined
  )
  const selectedUnavailable =
    selectedStatus?.snapshot?.transport === 'disconnected' ||
    isRuntimeHostKnownUnreachable(selectedStatus?.snapshot)
  const probePaired = Boolean(pairedId && !selectedUnavailable)
  const pairedCapabilities = useWindowsTerminalCapabilities(
    probePaired,
    false,
    undefined,
    pairedId ? { kind: 'environment', environmentId: pairedId } : { kind: 'local' }
  )
  const pairedDistros = probePaired
    ? pairedCapabilities.wslDistros
    : getCachedWindowsTerminalCapabilities(getWindowsTerminalCapabilityOwnerKey(pairedId))
        .wslDistros
  return useMemo(() => {
    const options: CnbAccountScopeOption[] = []
    const add = (
      location: CnbAccountLocation,
      name?: string,
      status?: RuntimeEnvironmentStatus
    ) => {
      const option = scopeOption(t, location, name, status)
      if (option) {
        options.push(option)
      }
    }
    if (allowLocal) {
      add({ kind: 'native' })
      for (const distro of capabilities.wslDistros) {
        add({ kind: 'wsl', distro })
      }
    }
    for (const environment of environments) {
      const status = environment.id === pairedId ? selectedStatus : undefined
      add({ kind: 'environment', environmentId: environment.id }, environment.name, status)
      if (environment.id !== pairedId) {
        continue
      }
      for (const distro of new Set(
        pinnedDistro ? [...pairedDistros, pinnedDistro] : pairedDistros
      )) {
        add(
          { kind: 'environment-wsl', environmentId: environment.id, distro },
          environment.name,
          status
        )
      }
    }
    return options
  }, [
    allowLocal,
    capabilities.wslDistros,
    environments,
    selectedStatus,
    pairedId,
    pairedDistros,
    pinnedDistro,
    t
  ])
}
