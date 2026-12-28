import type { GongfengErrorCode } from '../../../../../../shared/gongfeng/gongfeng-contracts'
import type { Translate } from '@/i18n/use-translate'
import { hostedReviewHostUpdateMessage } from '@/i18n/hosted-review-localized-copy'
import {
  isRateLimitRefresh,
  type ChecksPanelRefreshInput
} from '../review-state/checks-panel-review-state-model'
import type { ChecksPanelGroups } from '../panel/panel-groups'

export function checksPanelRefreshErrorText(
  {
    gongfengLookupError,
    manualRefreshError
  }: {
    gongfengLookupError: ChecksPanelGroups['review']['gongfengLookupError']
    manualRefreshError: ChecksPanelGroups['manualRefresh']['manualRefreshError']
  },
  refresh: ChecksPanelRefreshInput | undefined,
  t: Translate
): string | null {
  if (refresh?.status === 'error' || isRateLimitRefresh(refresh)) {
    return null
  }
  return gongfengLookupError
    ? gongfengReviewLookupErrorText(gongfengLookupError, t)
    : manualRefreshError
}

export function gongfengReviewLookupErrorText(error: GongfengErrorCode, t: Translate): string {
  switch (error) {
    case 'forbidden':
      return t(
        'gongfeng.review.forbidden',
        'This account cannot read merge requests in this project.'
      )
    case 'signed-out':
      return t(
        'gongfeng.review.signedOut',
        'Sign in with the Gongfeng CLI on the repository host, then refresh.'
      )
    case 'network':
      return t(
        'gongfeng.review.network',
        'Could not reach Gongfeng. Check the connection and refresh.'
      )
    case 'timeout':
      return t('gongfeng.review.timeout', 'The Gongfeng merge request lookup timed out.')
    case 'disconnected':
      return t('gongfeng.checks.disconnected', 'The repository host is disconnected.')
    case 'identity-mismatch':
      return t(
        'sourceControl.gongfengReview04.relink',
        'Could not verify the merge request for this project. For a saved review, link its original Gongfeng URL again.'
      )
    case 'not-found':
      return t(
        'gongfeng.review.unconfirmed',
        'Could not confirm a merge request for this branch and project.'
      )
    case 'unsupported-runtime':
      return hostedReviewHostUpdateMessage(t)
    case 'cli-incompatible':
    case 'cli-missing':
    case 'unsupported-scope':
    case 'invalid-input':
    case 'invalid-response':
    case 'limit':
    case 'not-gongfeng':
    case 'unavailable':
      return t(
        'gongfeng.review.unavailable',
        'Could not load the Gongfeng merge request. Refresh to try again.'
      )
  }
}
