import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import type { Translate } from '@/i18n/use-translate'
import { buildUpdateCardErrorModel } from './update-card-error-model'

const en = JSON.parse(readFileSync('src/renderer/src/i18n/locales/en.json', 'utf8'))
const zh = JSON.parse(readFileSync('src/renderer/src/i18n/locales/zh.json', 'utf8'))

function catalogTranslate(catalog: Record<string, unknown>): Translate {
  return (key, fallback, options) => {
    const value: unknown = key.split('.').reduce<unknown>((node, part) => {
      if (!node || typeof node !== 'object') {
        return undefined
      }
      const entries = new Map(Object.entries(node))
      return entries.get(part)
    }, catalog)
    const text: string = typeof value === 'string' ? value : fallback
    const entries: Map<string, unknown> | null =
      options && typeof options === 'object' ? new Map(Object.entries(options)) : null
    return entries
      ? text.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(entries.get(name) ?? ''))
      : text
  }
}

function buildModel(status: UpdateStatus, t: Translate) {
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

function unsignedStatus(): UpdateStatus {
  return {
    state: 'error',
    message: 'Orca 1.4.313-b10 is available.',
    messageCode: 'forkUnsignedOfficialRelease',
    messageParams: { version: '1.4.313-b10' },
    version: '1.4.313-b10',
    forkReleaseUrl: 'https://github.com/wojzj57/orca/releases/tag/v1.4.313-b10',
    retryable: false
  }
}

const ENGLISH_SENTENCE = /[A-Za-z]{4,}\s+[A-Za-z]{3,}\s+[A-Za-z]{3,}/

describe('Fork manual-install notice copy', () => {
  it('shows a neutral Chinese notice with the real version, source and manual install', () => {
    const model = buildModel(unsignedStatus(), catalogTranslate(zh))
    expect(model?.variant).toBe('manualRelease')
    expect(model?.title).toBe('发现新正式版')
    expect(model?.summary).toContain('1.4.313-b10')
    expect(model?.summary).toContain('wojzj57/orca')
    expect(model?.summary).toContain('手动安装')
    expect(model?.summary).not.toMatch(ENGLISH_SENTENCE)
    expect(model?.explainer).toContain('签名验证')
    expect(model?.manualLabel).toBe('打开发布页')
    expect(model?.manualLabel).not.toMatch(/[A-Za-z]/)
    expect(model?.detail).toBeUndefined()
  })

  it('keeps English copy natural and free of failure wording', () => {
    const model = buildModel(unsignedStatus(), catalogTranslate(en))
    expect(model?.title).toBe('New official release found')
    expect(model?.title).not.toMatch(/wasn't|failed|error/i)
    expect(model?.summary).toContain('1.4.313-b10')
    expect(model?.summary).toContain('wojzj57/orca')
    expect(model?.summary).toContain('run it manually')
    expect(model?.explainer).toContain('Signature verification is not configured')
    expect(model?.manualLabel).toBe('Open release page')
    expect(model?.detail).toBeUndefined()
  })

  it('still blocks real signature and download failures with a warning', () => {
    for (const messageCode of ['forkUpdateVerificationFailed', 'net::ERR_INTERNET_DISCONNECTED']) {
      const status: UpdateStatus = {
        state: 'error',
        message:
          messageCode === 'forkUpdateVerificationFailed'
            ? 'The official fork release could not be verified.'
            : messageCode,
        ...(messageCode === 'forkUpdateVerificationFailed'
          ? { messageCode: 'forkUpdateVerificationFailed' as const }
          : {})
      }
      const model = buildModel(status, catalogTranslate(en))
      expect(model?.variant, messageCode).not.toBe('manualRelease')
      expect(model?.forkRelease, messageCode).toBeUndefined()
    }
    const rawFailure = buildModel(
      { state: 'error', message: 'net::ERR_INTERNET_DISCONNECTED' },
      catalogTranslate(en)
    )
    expect(rawFailure?.title).toBe('Update Check Failed')
  })
})
