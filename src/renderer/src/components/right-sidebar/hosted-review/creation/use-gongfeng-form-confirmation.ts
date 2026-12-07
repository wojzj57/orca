import { useState } from 'react'
import type { GongfengFormOwner } from '@/store/slices/hosted-review/gongfeng-form-owner'
import { useTranslate } from '@/i18n/use-translate'

export function useGongfengFormConfirmation(
  enabled: boolean,
  owner: GongfengFormOwner | undefined
) {
  const t = useTranslate()
  const key = owner && JSON.stringify([owner.scope, owner.runtimeId])
  const [confirmed, setConfirmed] = useState(key)
  if (!enabled || key === confirmed) {
    return null
  }
  return {
    confirm: () => setConfirmed(key),
    label: t('sourceControl.gongfengReview04.confirmHostButton', 'Confirm host'),
    message: owner
      ? t(
          'sourceControl.gongfengReview04.confirmHost',
          'Review the refreshed form for runtime {{runtimeId}} and confirm the host.',
          { runtimeId: owner.runtimeId }
        )
      : t(
          'sourceControl.gongfengReview04.formHostChanged',
          'The repository host changed. Refresh the form and confirm the host before creating the MR.'
        )
  }
}
