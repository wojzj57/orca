import { agentHookMasterPatch } from '../../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { parseAgentHookAdmission } from '../../../../shared/agent-hook-listener/configuration/agent-hook-consent'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE } from '../../../../shared/feature-education/chat-ui-launch-tip-audience'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { getDefaultPersistedState } from '../../../../shared/orca-profiles/constants'
import { normalizeDisabledTuiAgents } from '../../../../shared/agent-launch/catalog/tui-agent-selection'
import { profileStateJsonMatchesAcceptance } from '../documents/profile-state-documents'
import { parseProfileStateRoot } from '../documents/profile-state-document-validation'
import {
  openProfileStateDatabase,
  openProfileStateDatabaseReadOnly
} from '../database/profile-state-database'
import { isSqliteAvailable as isProfileStateSqliteAvailable } from '../../../sqlite/sync-database'
import {
  readProfileStateDomains,
  readProfileStateDomainsWithRevisionFromDatabase
} from '../documents/profile-state-domain-reader'
import { writeProfileStateDomains } from '../documents/profile-state-domain-writes'
import { assertProfileStateCanInitialize } from '../recovery/profile-state-recovery-required'
import { classifyProfileStateStorage } from '../database/profile-state-storage-classification'
import { migrateProfileStateToSqlite } from '../startup/profile-state-migration'
import { ensureProfileStateAuthorityMarker } from '../database/profile-state-authority-marker'
import {
  isTelemetryOnlyProfile,
  NEW_PROFILE_COHORT_SEEDS,
                  ...NEW_PROFILE_UI_SEEDS,
                  groupBy: defaults.ui.groupBy,
                  ...ONE_SHOT_MIGRATION_MARKERS.ui
                }
              : NEW_PROFILE_UI_SEEDS
          )
        },
        {
          domain: 'chatUiLaunchTipAudience',
          payload: JSON.stringify(NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE)
        }
      )
    }
    writeProfileStateDomains(opened.db, { expectedRevision: revision, replacements })
    return {
      settingsPath: location.databaseFile,
      settings: projectAgentHookSettings(settings)
    }
  } finally {
    opened.db.close()
  }
}

export function assertOfflineProfileStateMutationRuntime(): void {
  if (!isProfileStateSqliteAvailable()) {
    throw new Error(
      'Changing agent hooks offline requires the bundled Orca CLI. Run that launcher, or start Orca and retry this command.'
    )
  }
}

function projectAgentHookSettings(
  settings: AgentHookSettingsUpdate['settings']
): AgentHookSettingsUpdate['settings'] {
  return {
    agentCmdOverrides: isPlainRecord(settings.agentCmdOverrides)
      ? Object.fromEntries(
          Object.entries(settings.agentCmdOverrides).filter(
            ([, value]) => typeof value === 'string'
          )
        )
      : {},
    disabledTuiAgents: Array.isArray(settings.disabledTuiAgents)
      ? settings.disabledTuiAgents.filter((value) => typeof value === 'string')
      : []
  }
}

function assertSqliteCapability(): void {
  if (!isProfileStateSqliteAvailable()) {
    throw new Error('SQLite profile state is present but this runtime cannot validate it')
  }
}

function assertAcceptedLegacyJson(
  location: ProfileStateOfflineLocation,
  classification: 'sqlite-only' | 'both'
): void {
  if (classification === 'sqlite-only') {
    if (!existsSync(location.databaseFile)) {
      throw new Error('SQLite profile state has an orphaned database sidecar')
    }
    return
  }

  const rawJson = readFileSync(location.dataFile, 'utf8')
  const opened = openProfileStateDatabaseReadOnly(location.databaseFile, location.profileId)
  try {
    if (!profileStateJsonMatchesAcceptance(opened.db, rawJson)) {
      throw new Error(
        'Profile state has both JSON and SQLite storage without a matching acceptance marker'
      )
    }
  } finally {
    opened.db.close()
  }
}

function readAgentHookSettingsFromJson(dataFile: string): AgentHookSettings {
  const settings = existsSync(dataFile)
    ? parseProfileStateRoot(readFileSync(dataFile, 'utf8')).settings
    : getDefaultPersistedState(homedir()).settings
  return readAgentHookSettingsFromSettingsValue(settings)
}

function readAgentHookSettingsFromSettingsValue(value: unknown): AgentHookSettings {
  const settings = isPlainRecord(value) ? value : {}
  const admission = parseAgentHookAdmission(
    settings.agentHookAdmission,
    settings.agentStatusHooksEnabled !== false
  )
  return {
    ...(admission ? { agentHookAdmission: admission } : {}),
    agentStatusHooksEnabled: settings.agentStatusHooksEnabled !== false,
    disabledTuiAgents: normalizeDisabledTuiAgents(settings.disabledTuiAgents)
  }
}
