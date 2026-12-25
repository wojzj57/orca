import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrcaI18n, type OrcaI18n } from '../../../shared/i18n/orca-i18n-instance'
import {
  ORCAB_APP_NAME,
  ORCA_APP_NAME,
  readForkBrandArgument,
  resolveDisplayAppName
} from '../../../shared/app-lifecycle/identity/fork-brand'
import { createGpuAccelerationAboutPanelOptions } from '../../menu/gpu-acceleration-about-panel'
import { workspaceIdentityOf } from '../../../shared/window-ownership/window-claims'

const FORK_IDENTITY = '{\n  "schemaVersion": 1,\n  "product": "com.wojzj57.orca"\n}\n'
let resourcesPath: string

async function load() {
  vi.resetModules()
  return import('./fork-brand')
}

function writeIdentity(bytes: string): void {
  writeFileSync(join(resourcesPath, 'orca-fork-identity.json'), bytes)
}

beforeEach(() => {
  resourcesPath = mkdtempSync(join(tmpdir(), 'orcab-brand-'))
  Object.assign(process, { resourcesPath })
  process.env.ORCA_PACKAGED_APP = '1'
})

afterEach(() => {
  rmSync(resourcesPath, { recursive: true, force: true })
  Reflect.deleteProperty(process, 'resourcesPath')
  delete process.env.ORCA_PACKAGED_APP
})

describe('packaged fork display name', () => {
  it('shows Orcab only for the trusted Windows x64 fork identity and keeps the official name otherwise', async () => {
    writeIdentity(FORK_IDENTITY)
    const fork = await load()
    expect(fork.getDisplayAppName()).toBe('Orcab')
    expect(fork.formatDisplayAppNameArgument()).toBe('--orca-fork-brand')

    for (const bytes of [
      '{"schemaVersion":1,"product":"com.stablyai.orca"}',
      '{"schemaVersion":2,"product":"com.wojzj57.orca"}',
      '{"schemaVersion":1,"product":"com.wojzj57.orca","version":"1.4.319-b1"}',
      'not json'
    ]) {
      writeIdentity(bytes)
      const official = await load()
      expect(official.getDisplayAppName()).toBe('Orca')
      expect(official.formatDisplayAppNameArgument()).toBeNull()
    }

    rmSync(join(resourcesPath, 'orca-fork-identity.json'))
    const missing = await load()
    expect(missing.getDisplayAppName()).toBe('Orca')

    process.env.ORCA_PACKAGED_APP = '1'
    const inherited = await load()
    expect(inherited.getDisplayAppName()).toBe('Orca')
    expect(inherited.formatDisplayAppNameArgument()).toBeNull()
    writeIdentity('{"schemaVersion":1,"product":"com.stablyai.orca"}')
    const inheritedBad = await load()
    expect(inheritedBad.getDisplayAppName()).toBe('Orca')

    process.env.ORCA_PACKAGED_APP = '0'
    const dev = await load()
    expect(dev.getDisplayAppName()).toBe('Orca')
    expect(dev.formatDisplayAppNameArgument()).toBeNull()

    const previousPlatform = process.platform
    writeIdentity(FORK_IDENTITY)
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    process.env.ORCA_PACKAGED_APP = '1'
    try {
      const mac = await load()
      expect(mac.getDisplayAppName()).toBe('Orca')
    } finally {
      Object.defineProperty(process, 'platform', { value: previousPlatform, configurable: true })
    }
  })
})

describe('display surfaces use the packaged brand without changing app.name', () => {
  function translateFor(locale: string): OrcaI18n['translate'] {
    const catalog: Record<string, unknown> = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '../../../renderer/src/i18n/locales', `${locale}.json`),
        'utf8'
      )
    )
    const instance = createOrcaI18n({
      loadCatalog: (language) => (language === locale ? Promise.resolve(catalog) : undefined),
      englishResources: {}
    })
    instance.i18n.changeLanguage(locale)
    return instance.translate
  }

  const translate = translateFor('en')
  const zh = translateFor('zh')

  it('formats window titles, status glyphs and the About panel with the display name', async () => {
    writeIdentity(FORK_IDENTITY)
    const { getDisplayAppName, formatDisplayAppNameArgument, formatFullWindowTitle } = await load()
    const appName = getDisplayAppName()
    const base = formatFullWindowTitle('win-1', 'api', 'main', translate)
    expect(base).toBe('Orcab · api')
    expect(formatFullWindowTitle('main', 'api', 'main', translate)).toBe('Orcab')
    expect(formatFullWindowTitle('win-1', '', 'main', translate)).toBe('Orcab')
    expect(formatFullWindowTitle('win-1', 'win-1', 'main', translate)).toBe('Orcab')
    const { formatWindowTitleWithStatus, WindowTitleStatusCoordinator } =
      await import('../../window/window-title-status-coordinator')
    expect(formatWindowTitleWithStatus(base, 'working')).toBe('◌ Orcab · api')
    expect(formatWindowTitleWithStatus(base, 'attention')).toBe('● Orcab · api')
    const applied: string[] = []
    const coordinator = new WindowTitleStatusCoordinator({
      ownerOf: () => 'win-1',
      listFullWindowKeys: () => ['win-1'],
      getBaseTitle: () => base,
      setWindowTitle: (_key, title) => applied.push(title)
    })
    const ws = workspaceIdentityOf('local', 'folder::r1')
    coordinator.recordPaneStatus('pane-1', ws, 'working')
    coordinator.invalidateBaseTitles()
    coordinator.recordPaneStatus('pane-1', ws, null)
    expect(applied).toEqual(['◌ Orcab · api', 'Orcab · api'])
    expect(
      createGpuAccelerationAboutPanelOptions({
        appName,
        appVersion: '1.4.319-b1',
        platform: 'win32',
        gpuFallbackActive: false,
        gpuFeatureStatus: null
      }).applicationName
    ).toBe('Orcab')
    expect(resolveDisplayAppName(readForkBrandArgument([formatDisplayAppNameArgument()!]))).toBe(
      ORCAB_APP_NAME
    )
    expect(formatFullWindowTitle('win-1', 'api', 'main', zh)).toBe('Orcab · api')
    expect(zh('menu.about', '', { appName })).toBe('关于 Orcab')
    expect(translate('menu.about', 'About {{appName}}', { appName })).toBe('About Orcab')
    expect(translate('tray.activityWaiting', '{{appName}} - activity waiting', { appName })).toBe(
      'Orcab - activity waiting'
    )
    expect(
      translate('native.dialog.dashboardTitle', '{{appName}} Agent Dashboard', { appName })
    ).toBe('Orcab Agent Dashboard')

    const official = ORCA_APP_NAME
    expect(
      translate('menu.windowTitleFormat', '{{title}} — {{appName}}', {
        title: 'api',
        appName: official
      })
    ).toBe('api — Orca')
    expect(translate('menu.about', 'About {{appName}}', { appName: official })).toBe('About Orca')
    expect(
      translate('tray.activityWaiting', '{{appName}} - activity waiting', { appName: official })
    ).toBe('Orca - activity waiting')

    rmSync(join(resourcesPath, 'orca-fork-identity.json'))
    const officialBrand = await load()
    expect(officialBrand.formatFullWindowTitle('win-1', 'api', 'main', translate)).toBe(
      'api — Orca'
    )
    expect(officialBrand.formatFullWindowTitle('win-1', 'api', 'main', zh)).toBe('api — Orca')
    expect(officialBrand.isForkBrand()).toBe(false)
  })

  it('reads the one production identity marker for both real a and b build shapes', async () => {
    const root = resolve(import.meta.dirname, '../../../..')
    const builder = readFileSync(resolve(root, 'config/electron-builder.config.cjs'), 'utf8')
    const prerelease = readFileSync(
      resolve(root, '.github/workflows/fork-windows-prerelease.yml'),
      'utf8'
    )
    const promotion = readFileSync(
      resolve(root, '.github/workflows/fork-windows-promotion.yml'),
      'utf8'
    )
    const identityContract = readFileSync(
      resolve(root, 'config/scripts/fork-release/fork-identity-contract.mjs'),
      'utf8'
    )
    for (const workflow of [prerelease, promotion]) {
      expect(workflow).toContain("ORCA_FORK_RELEASE: '1'")
      expect(builder).toContain('FORK_IDENTITY_SOURCE')
      expect(identityContract).toContain('forkIdentityExtraResource')
      expect(identityContract).toContain("FORK_IDENTITY_PRODUCT = 'com.wojzj57.orca'")
      expect(workflow.length).toBeGreaterThan(0)
    }
    const { collectForkIdentityConfigProblems, forkIdentityExtraResource } =
      await import('../../../../config/scripts/fork-release/fork-identity-contract.mjs')
    const config = {
      win: {
        appId: 'com.wojzj57.orca',
        extraResources: [forkIdentityExtraResource()]
      },
      mac: { extraResources: [] },
      linux: { extraResources: [] },
      files: []
    }
    expect(
      collectForkIdentityConfigProblems({
        config,
        env: { ORCA_FORK_RELEASE: '1' },
        argv: ['--win', 'nsis', '--x64'],
        platform: 'win32',
        identity: { schemaVersion: 1, product: 'com.wojzj57.orca' }
      })
    ).toEqual([])
    writeIdentity(FORK_IDENTITY)
    const brand = await load()
    expect(brand.getDisplayAppName()).toBe('Orcab')
    expect(
      resolveDisplayAppName(readForkBrandArgument([brand.formatDisplayAppNameArgument()!]))
    ).toBe(ORCAB_APP_NAME)
    rmSync(join(resourcesPath, 'orca-fork-identity.json'))
    const official = await load()
    expect(
      resolveDisplayAppName(readForkBrandArgument([official.formatDisplayAppNameArgument() ?? '']))
    ).toBe(ORCA_APP_NAME)
  })
})
