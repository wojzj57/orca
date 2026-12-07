import type { Translate } from '@/i18n/use-translate'
import type { PRCheckDetail } from '../../../../../../shared/github/checks/check-types'
import {
  getProviderChecksOutcome,
  summarizeProviderChecks
} from '../../../../../../shared/source-control/checks/provider-check-summary'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'

export function gongfengMrStateLabel(state: HostedReviewInfo['state'], t: Translate) {
  switch (state) {
    case 'open':
      return t('gongfeng.status.open', 'Open')
    case 'closed':
      return t('gongfeng.status.closed', 'Closed')
    case 'merged':
      return t('gongfeng.status.merged', 'Merged')
    case 'draft':
      return t('gongfeng.status.draft', 'Draft')
  }
}

export function gongfengCheckTone(status: string) {
  switch (status.toLowerCase()) {
    case 'success':
      return 'success'
    case 'failed':
    case 'failure':
    case 'error':
      return 'failure'
    case 'running':
    case 'pending':
      return 'pending'
    case 'canceled':
    case 'cancelled':
      return 'cancelled'
    case 'skipped':
      return 'skipped'
    default:
      return 'neutral'
  }
}

export function gongfengCheckLabel(status: string, t: Translate) {
  switch (gongfengCheckTone(status)) {
    case 'success':
      return t('gongfeng.status.success', 'Passed')
    case 'failure':
      return t('gongfeng.status.failure', 'Failed')
    case 'pending':
      return status.toLowerCase() === 'running'
        ? t('gongfeng.status.running', 'Running')
        : t('gongfeng.status.pending', 'Pending')
    case 'cancelled':
      return t('gongfeng.status.cancelled', 'Cancelled')
    case 'skipped':
      return t('gongfeng.status.skipped', 'Skipped')
    case 'neutral':
      return t('gongfeng.status.unknown', 'Unknown')
  }
}

export function gongfengChecksOutcome(checks: readonly PRCheckDetail[]) {
  const outcome = getProviderChecksOutcome(summarizeProviderChecks(checks))
  if (outcome === 'none') {
    return 'noChecks'
  }
  if (outcome === 'failure') {
    return 'failing'
  }
  return outcome
}

export type GongfengChecksOutcome = ReturnType<typeof gongfengChecksOutcome>
