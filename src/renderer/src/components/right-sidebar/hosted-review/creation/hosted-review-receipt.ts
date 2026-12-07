import { toast } from 'sonner'
import type { HostedReviewProvider } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import {
  localizedHostedReviewCopy,
  resolveSupportedHostedReviewCopyProvider
} from '@/i18n/hosted-review-localized-copy'
import { translate } from '@/i18n/i18n'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

export function showHostedReviewReceipt(
  provider: HostedReviewProvider,
  review: { number?: number; url: string },
  worktreeId: string,
  existing = false
): void {
  const copy = localizedHostedReviewCopy(resolveSupportedHostedReviewCopyProvider(provider))
  const label = !review.number
    ? copy.titleLabel
    : provider === 'gongfeng'
      ? translate('gongfeng.review.number', 'Gongfeng MR !{{iid}}', { iid: review.number })
      : `${copy.titleLabel} #${review.number}`
  let message = label
  if (existing) {
    message =
      review.number && provider !== 'gongfeng'
        ? translate(
            'auto.components.right.sidebar.SourceControl.eef5446523',
            '{{value0}} #{{value1}} is already open',
            { value0: copy.titleLabel, value1: review.number }
          )
        : translate(
            'auto.components.right.sidebar.SourceControl.d6fb1df5fe',
            '{{value0}} is already open',
            { value0: label }
          )
  }
  toast.success(message, {
    action: {
      label: translate(
        'auto.components.right.sidebar.SourceControl.812cb992ee',
        'Open on {{value0}}',
        { value0: copy.providerName }
      ),
      onClick: () => openAppHttpLink(review.url, { worktreeId })
    }
  })
}
