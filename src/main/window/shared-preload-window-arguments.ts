import {
  BACKEND_DOCUMENT_IPC_ARGUMENT,
  BACKEND_OWNER_ARGUMENT,
  isDesktopCoreOwnerBackend
} from '../../shared/backend/desktop-core-owner-switch'
import { BUN_AOT_RUNTIME_ACTIVE_ARGUMENT } from '../../shared/runtime/bun-aot-runtime-contract'
import {
  resolveDesktopBunAotRuntimePath,
  resolveDevBunAotCoreRuntimePath
} from '../../shared/runtime/desktop-bun-aot-runtime'
import { mainProcessState as state } from '../startup/main-process-state'
import { formatDisplayAppNameArgument } from '../app-lifecycle/identity/fork-brand'
import { wslHostsWindowArguments } from '../wsl/host-lifecycle/wsl-host-gate'

/** Argv every window on the shared preload needs from birth; the sandboxed renderer can read neither env nor disk. */
export function sharedPreloadWindowArguments(fullWindow = false): string[] {
  const backend = isDesktopCoreOwnerBackend() && !state.isServeMode
  return [
    ...wslHostsWindowArguments(),
    ...(displayAppNameArgument ? [displayAppNameArgument] : []),
    ...(backend ? [BACKEND_OWNER_ARGUMENT] : []),
    ...(displayAppNameArgument ? [displayAppNameArgument] : []),
    ...(backend && fullWindow && !resolveDevBunAotCoreRuntimePath()
    ...(displayAppNameArgument ? [displayAppNameArgument] : []),
      ? [BACKEND_DOCUMENT_IPC_ARGUMENT]
    ...(displayAppNameArgument ? [displayAppNameArgument] : []),
      : []),
    ...(displayAppNameArgument ? [displayAppNameArgument] : []),
    ...(resolveDesktopBunAotRuntimePath() !== null ? [BUN_AOT_RUNTIME_ACTIVE_ARGUMENT] : [])
  ]
}
