import type { GongfengErrorCode } from '../../../../../shared/gongfeng/gongfeng-contracts'
import type { Translate } from '@/i18n/use-translate'

export function gongfengConnectionError(error: GongfengErrorCode | 'wsl-stopped', t: Translate) {
  switch (error) {
    case 'cli-missing':
      return {
        label: t('gongfengIntegration.cliMissing', 'CLI not found'),
        detail: t(
          'gongfengIntegration.install',
          'Install the Gongfeng CLI in this environment and make sure gongfeng is on PATH.'
        )
      }
    case 'cli-incompatible':
      return {
        label: t('gongfengIntegration.cliIncompatible', 'Incompatible CLI'),
        detail: t(
          'gongfengIntegration.upgradeCli',
          'Update the Gongfeng CLI in this environment, then check again.'
        )
      }
    case 'signed-out':
      return {
        label: t('gongfengIntegration.signedOut', 'Signed out'),
        detail: t(
          'gongfengIntegration.login',
          'Run the login command in this account scope’s terminal. Enter your private token at the hidden prompt, then re-check.'
        )
      }
    case 'forbidden':
      return {
        label: t('gongfengIntegration.forbidden', 'Access denied'),
        detail: t(
          'gongfengIntegration.checkAccess',
          'Verify that this CLI account can access git.woa.com. For a paired host, also check that the pairing permits account checks.'
        )
      }
    case 'disconnected':
      return {
        label: t('gongfengIntegration.disconnected', 'Host disconnected'),
        detail: t(
          'gongfengIntegration.reconnect',
          'Reconnect this server, then re-check its account.'
        )
      }
    case 'unsupported-scope':
      return {
        label: t('gongfengIntegration.scopeUnavailable', 'Environment unavailable'),
        detail: t(
          'gongfengIntegration.selectScope',
          'Open Remote Servers to inspect this account scope, then re-check.'
        )
      }
    case 'unsupported-runtime':
      return {
        label: t('gongfengIntegration.oldHost', 'Host update required'),
        detail: t(
          'gongfengIntegration.updateHost',
          'Update Orca on the selected host, reconnect it, then check again.'
        )
      }
    case 'wsl-stopped':
      return {
        label: t('gongfengIntegration.wslStopped', 'WSL is stopped'),
        detail: t(
          'gongfengIntegration.wslStoppedHint',
          'Select Re-check to start this distribution and check the connection.'
        )
      }
    case 'timeout':
      return {
        label: t('gongfengIntegration.timeout', 'Check timed out'),
        detail: t(
          'gongfengIntegration.retryNetwork',
          'Check that the selected host can reach git.woa.com, then try again.'
        )
      }
    case 'network':
      return {
        label: t('gongfengIntegration.network', 'Network error'),
        detail: t(
          'gongfengIntegration.retryNetwork',
          'Check that the selected host can reach git.woa.com, then try again.'
        )
      }
    case 'identity-mismatch':
    case 'invalid-input':
    case 'invalid-response':
    case 'limit':
    case 'not-found':
    case 'not-gongfeng':
    case 'unavailable':
      return {
        label: t('gongfengIntegration.unverified', 'Unable to verify'),
        detail: t(
          'gongfengIntegration.retry',
          'Verify the CLI version and sign-in on the selected host, then try again.'
        )
      }
  }
}
