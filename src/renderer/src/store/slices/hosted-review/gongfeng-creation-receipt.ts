import type {
  CreateHostedReviewResult,
  HostedReviewSummary
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { localizedHostedReviewCopy } from '@/i18n/hosted-review-localized-copy'
import { translate } from '@/i18n/i18n'

export function unconfirmedCreation(): CreateHostedReviewResult {
  return {
    ok: false,
    code: 'unknown_completion',
    reason: 'creation_unconfirmed',
    error: translate(
      'sourceControl.gongfengReview04.creationUnconfirmed',
      'The MR may have been created. Reconnect to the original repository host and refresh the branch review to confirm.'
    )
  }
}

export function alreadyExists(review: HostedReviewSummary): CreateHostedReviewResult {
  return {
    ok: false,
    code: 'already_exists',
    reason: 'existing_review',
    error: translate(
      'sourceControl.createReviewFailure.existingReview',
      'A {{reviewLabel}} already exists for this branch.',
      { reviewLabel: localizedHostedReviewCopy('gongfeng').reviewLabel }
    ),
    existingReview: { number: review.number, url: review.url, gongfeng: review.gongfeng }
  }
}
