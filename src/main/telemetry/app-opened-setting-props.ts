import { getManagedDataAccountService } from '../managed-data-accounts/service'
import { resolveDesktopBunAotRuntimePath } from '../../shared/runtime/desktop-bun-aot-runtime'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
    opencode_saved_accounts: savedOpenCodeAccounts(),
    automatic_account_switching: settings.automaticAccountSwitching === true,
    unified_sidebar_mode: unifiedSidebarMode(settings),
    app_rail_enabled: appRail,
    activity_center_enabled: appRail && settings.experimentalActivityCenter === true,
    app_rail_auto_hide: appRail && settings.appRailAutoHide === true,
    bot_workspace_cleanup_enabled: settings.workspaceCleanupPolicy?.botWorkspaces.enabled !== false,
    ...(isHealthSampled(settings.telemetry?.installId) ? { health_sampled: true as const } : {}),
    ...(birthProofPending ? {} : { hook_profile: agentHookProfile(settings) }),
    hooks: agentHookState(settings, birthProofPending),
    surface: agentHookSurface(settings)
  }
}
