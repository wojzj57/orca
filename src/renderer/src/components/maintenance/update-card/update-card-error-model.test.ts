import { describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import type { Translate } from '@/i18n/use-translate'
import { buildUpdateCardErrorModel } from './update-card-error-model'

const t: Translate = (_key, fallback, options) => {
  const record: Record<string, unknown> | null =
    options && typeof options === 'object' ? options : null
  return typeof fallback === 'string' && record
    ? fallback.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(record[name] ?? ''))
    : fallback
}

function buildModel(status: UpdateStatus, onRecheck = vi.fn()) {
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
      onRecheck,
      onInstallRetry: vi.fn(),
      onQuitToInstall: vi.fn()
    },
    t
  )
}

describe('buildUpdateCardErrorModel', () => {
  it('shows a pending release as a neutral wait with a re-check', () => {
    const onRecheck = vi.fn()
    const model = buildModel(
      { state: 'error', message: 'release files pending', messageCode: 'releaseNotReady' },
      onRecheck
    )
    expect(model?.variant).toBe('waiting')
    expect(model?.closeKind).toBe('dismiss')
    expect(model?.title).toBe('No update yet')
    expect(model?.primaryAction?.label).toBe('Re-check')
    model?.primaryAction?.onClick()
    expect(onRecheck).toHaveBeenCalledOnce()
  })

  it('opens only the exact Fork b release page for the unsigned notice', () => {
    const model = buildModel({
      state: 'error',
      message: 'Orca 1.4.313-b10 is available.',
      messageCode: 'forkUnsignedOfficialRelease',
      messageParams: { version: '1.4.313-b10' },
      version: '1.4.313-b10',
      forkReleaseUrl: 'https://github.com/wojzj57/orca/releases/tag/v1.4.313-b10',
      retryable: false
    })
    expect(model?.variant).toBe('manualRelease')
    expect(model?.title).toBe('New official release found')
    expect(model?.summary).toContain('1.4.313-b10')
    expect(model?.summary).toContain('wojzj57/orca')
    expect(model?.summary).toContain('manually')
    expect(model?.explainer).toContain('Signature verification is not configured')
    expect(model?.detail).toBeUndefined()
    expect(model?.manualLabel).toBe('Open release page')
    expect(model?.releaseUrl).toBe('https://github.com/wojzj57/orca/releases/tag/v1.4.313-b10')
    expect(model?.primaryAction).toBeUndefined()
    expect(model?.closeKind).toBe('dismiss')
  })

  it('still shows a plain check failure as an error', () => {
    const model = buildModel({ state: 'error', message: 'net::ERR_INTERNET_DISCONNECTED' })
    expect(model?.variant).toBeUndefined()
    expect(model?.closeKind).toBeUndefined()
    expect(model?.title).toBe('Update Check Failed')
  })
})
