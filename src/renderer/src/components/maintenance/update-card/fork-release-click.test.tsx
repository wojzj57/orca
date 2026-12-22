// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import type { Translate } from '@/i18n/use-translate'
import { buildUpdateCardErrorModel } from './update-card-error-model'
import { UpdateErrorCardContent } from './UpdateErrorCardContent'
import { getForkReleaseUrl } from '../../../../../shared/updater/fork-release-update-policy'

const { openForkRelease, openUrl, openExternal } = vi.hoisted(() => ({
  openForkRelease: vi.fn(async () => undefined),
  openUrl: vi.fn(async (_url: string) => undefined),
  openExternal: vi.fn(async (_url: string) => undefined)
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: (): Translate => (_key, fallback) => fallback
}))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))

function withApi(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      updater: { openForkRelease },
      shell: { openUrl }
    }
  })
}

const t: Translate = (_key, fallback) => fallback

function modelFor(status: UpdateStatus) {
  return buildUpdateCardErrorModel(
    {
      status,
      isLocalBuild: false,
      cachedVersion: null,
      installError: null,
      compatibilityRelaunching: false,
      compatibilitySetupError: null,
      onChooseLocalBuild: vi.fn(),
      onEnableHttp1Compatibility: vi.fn(),
      onRetryDownload: vi.fn(),
      onRecheck: vi.fn(),
      onInstallRetry: vi.fn(),
      onQuitToInstall: vi.fn()
    },
    t
  )
}

function unsignedStatus(forkReleaseUrl: string): UpdateStatus {
  return {
    state: 'error',
    message: 'Orca 1.4.313-b10 is available.',
    messageCode: 'forkUnsignedOfficialRelease',
    messageParams: { version: '1.4.313-b10' },
    version: '1.4.313-b10',
    forkReleaseUrl,
    retryable: false
  }
}

describe('Fork release-page click chain', () => {
  beforeEach(() => {
    withApi()
    openForkRelease.mockClear()
    openUrl.mockClear()
    openExternal.mockClear()
  })

  afterEach(cleanup)

  it('goes from the real status through the button to the controlled updater IPC, not shell.openUrl', async () => {
    const status = unsignedStatus(getForkReleaseUrl('v1.4.313-b10'))
    const model = modelFor(status)
    expect(model?.forkRelease).toBe(true)
    render(<UpdateErrorCardContent {...model!} onClose={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Open release page' })
    fireEvent.click(button)
    await Promise.resolve()
    expect(openForkRelease).toHaveBeenCalledOnce()
    expect(openUrl).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Show details/i })).toBeNull()
  })

  it('never hands an upstream, external, a-series, wrong-version or stale URL to the system opener', async () => {
    const badUrls = [
      'https://github.com/stablyai/orca/releases/tag/v1.4.313-b10',
      'https://evil.test/releases/tag/v1.4.313-b10',
      'https://github.com/wojzj57/orca/releases/tag/v1.4.313-a9',
      'https://github.com/wojzj57/orca/releases/tag/v1.4.313-b9',
      'https://github.com/wojzj57/orca/releases/tag/v1.4.312-b1'
    ]
    for (const url of badUrls) {
      cleanup()
      openForkRelease.mockClear()
      const model = modelFor(unsignedStatus(url))
      expect(model?.forkRelease, url).toBe(true)
      render(<UpdateErrorCardContent {...model!} onClose={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open release page' }))
      await Promise.resolve()
      expect(openUrl, url).not.toHaveBeenCalled()
      expect(openForkRelease, url).toHaveBeenCalledTimes(1)
    }
    // Rejecting the candidate happens in main; the renderer never opens arbitrary URLs itself.
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('keeps the generic release-notes path for ordinary errors', async () => {
    const model = modelFor({ state: 'error', message: 'net::ERR_INTERNET_DISCONNECTED' })
    expect(model?.forkRelease).toBeUndefined()
  })
})
