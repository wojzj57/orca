import { normalizeTrustedReviewUrl } from '../review-state/checks-panel-review-lookup-authority'
import type { PRCheckDetail } from '../../../../../../shared/github/checks/check-types'
import type { GongfengCheck } from '../../../../../../shared/gongfeng/gongfeng-contracts'
import { gongfengCheckTone } from './gongfeng-status'

const TONE_TO_CONCLUSION: Record<
  ReturnType<typeof gongfengCheckTone>,
  PRCheckDetail['conclusion']
> = {
  success: 'success',
  failure: 'failure',
  pending: 'pending',
  cancelled: 'cancelled',
  skipped: 'skipped',
  neutral: 'neutral'
}

/** Gongfeng checks only supply a status, a name and an optional trusted detail URL. */
export function gongfengCheckToPRCheckDetail(check: GongfengCheck): PRCheckDetail {
  const tone = gongfengCheckTone(check.status)
  return {
    name: check.name,
    status:
      tone === 'pending'
        ? check.status.toLowerCase() === 'running'
          ? 'in_progress'
          : 'queued'
        : 'completed',
    conclusion: TONE_TO_CONCLUSION[tone],
    url: normalizeTrustedReviewUrl(check.url)
  }
}
