import type { Translate } from '@/i18n/use-translate'
import type { IntegrationCardStatusTone } from '../presentation/integration-card-shell'
import type { CnbErrorCode } from '../../../../../shared/cnb/identity/cnb-error-codes'

export function cnbStatusLabel(state: string, t: Translate): string {
  switch (state) {
    case 'signed-in':
      return t('auto.components.integrations.cnb.statusConnected', 'Connected')
    case 'signed-out':
      return t('auto.components.integrations.cnb.statusSignedOut', 'Not signed in')
    case 'cli-missing':
      return t('auto.components.integrations.cnb.statusCliMissing', 'CLI not installed')
    case 'cli-incompatible':
      return t('auto.components.integrations.cnb.statusCliIncompatible', 'CLI incompatible')
    case 'cli-unavailable':
    case 'unsupported':
      return t('auto.components.integrations.cnb.statusUnavailable', 'Unavailable')
    case 'query-failed':
      return t('auto.components.integrations.cnb.statusQueryFailed', 'Check failed')
    default:
      return ''
  }
}

export function cnbStatusTone(state: string): IntegrationCardStatusTone {
  if (state === 'signed-in') {
    return 'connected'
  }
  return state === 'checking' ? 'neutral' : 'attention'
}

export function cnbStatusDetail(state: string, t: Translate, error?: CnbErrorCode | null): string {
  if (error === 'cnb_cli_runtime_too_old') {
    return t(
      'auto.components.integrations.cnb.runtimeUpdateRequired',
      'Update Orca on this server to check its CNB account.'
    )
  }
  if (error === 'cnb_scope_identity_changed') {
    return t(
      'auto.components.integrations.cnb.scopeIdentityChanged',
      'The default Linux user changed. Re-check this scope to use the current user.'
    )
  }
  if (error === 'cnb_login_in_progress') {
    return t(
      'auto.components.integrations.cnb.loginInProgress',
      'A CNB sign-in is already running for this user. Try again after it finishes.'
    )
  }
  if (state === 'signed-in') {
    return t(
      'auto.components.integrations.cnb.connectedDetail',
      'This scope’s CLI session is available to projects and Git in the same environment.'
    )
  }
  if (state === 'cli-missing') {
    return t(
      'auto.components.integrations.cnb.cliMissingDetail',
      'Install the official CNB CLI 1.25.0 in this scope, then re-check.'
    )
  }
  if (state === 'cli-incompatible') {
    return t(
      'auto.components.integrations.cnb.cliIncompatibleDetail',
      'The CNB CLI in this scope could not be verified. Install the official supported version.'
    )
  }
  if (state === 'cli-unavailable' || state === 'unsupported') {
    return t(
      'auto.components.integrations.cnb.scopeUnavailableDetail',
      'This scope is unreachable or cannot run the CNB CLI. Reconnect the host or choose another scope.'
    )
  }
  if (state === 'query-failed') {
    return t(
      'auto.components.integrations.cnb.queryFailedDetail',
      'Could not read the CNB sign-in state here. Network or permission problems do not mean you are signed out.'
    )
  }
  if (state === 'signed-out') {
    return t(
      'auto.components.integrations.cnb.signedOutDetail',
      'Sign in once in this scope. Projects and terminals in the same environment reuse this session.'
    )
  }
  return t('auto.components.integrations.cnb.checking', 'Checking CNB account…')
}
