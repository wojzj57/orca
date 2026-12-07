import { expect, it } from 'vitest'
import type { Translate } from '../../i18n/mobile-i18n'
import { TASK_PROVIDERS } from '../../../../src/shared/work-items/task-providers'
import { PROVIDER_LABELS, providerEmptyLabel } from './mobile-task-view-options'

const translate: Translate = (_key, fallback) => fallback

it('labels every task provider and gives desktop-only providers a desktop fallback', () => {
  for (const provider of TASK_PROVIDERS) {
    expect(PROVIDER_LABELS[provider]).toBeTruthy()
    expect(providerEmptyLabel(translate, provider).length).toBeGreaterThan(0)
  }
  expect(providerEmptyLabel(translate, 'cnb')).toContain('desktop')
})
