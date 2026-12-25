import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import {
  ORCAB_DISPLAY_NAME,
  ORCAB_RECOVERY_ASSETS,
  ORCA_EXECUTABLE,
  collectInstallerIdentityProblems,
  collectRecoveryPayloadProblems,
  orcabDisplayName,
  orcabRecoveryExtraResources
} from './orcab-installer-contract.cjs'

const require = createRequire(import.meta.url)

function config(env = {}) {
  for (const [key, value] of Object.entries({
    ORCA_FORK_RELEASE: undefined,
    ORCA_LOCAL_BUILD_VERSION: undefined,
    ...env
  })) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  delete require.cache[require.resolve('../../electron-builder.config.cjs')]
  return require('../../electron-builder.config.cjs')
}

describe('Orcab installer identity contract', () => {
  it('only names Windows x64 fork builds Orcab', () => {
    expect(orcabDisplayName({ forkRelease: true })).toBe(ORCAB_DISPLAY_NAME)
    expect(orcabDisplayName({ forkRelease: false })).toBe('Orca')
    expect(orcabDisplayName({ forkRelease: true, arch: 'arm64' })).toBe('Orca')
    expect(orcabDisplayName({ forkRelease: true, platform: 'darwin' })).toBe('Orca')
  })

  it('loads the real fork config with Orcab shortcuts and untouched internal names', () => {
    const fork = config({ ORCA_FORK_RELEASE: '1' })
    expect(collectInstallerIdentityProblems(fork, { forkRelease: true })).toEqual([])
    expect(fork.productName).toBe(ORCAB_DISPLAY_NAME)
    expect(fork.win.executableName).toBe('Orca')
    expect(fork.win.appId).toBe('com.wojzj57.orca')
    expect(fork.protocols).toEqual([{ name: 'Orca', schemes: ['orca'] }])
    expect(fork.nsis.shortcutName).toBe('${productName}')
    expect(fork.nsis.uninstallDisplayName).toBe('${productName}')
    expect(fork.nsis.createDesktopShortcut).toBe('always')
    expect(fork.nsis.artifactName).toBe('orca-windows-setup.${ext}')
  })

  it('keeps the official config on the official name and app id', () => {
    const official = config({})
    expect(collectInstallerIdentityProblems(official, {})).toEqual([])
    expect(official.productName).toBe('Orca')
    expect(official.win.appId).toBeUndefined()
    expect(
      collectRecoveryPayloadProblems(official.win.extraResources, { expected: false })
    ).toEqual([])
  })

  it('ships exactly one independent recovery payload on fork builds only', () => {
    const fork = config({ ORCA_FORK_RELEASE: '1' })
    expect(collectRecoveryPayloadProblems(fork.win.extraResources, { expected: false })).toEqual([])
    expect(ORCAB_RECOVERY_ASSETS.length).toBe(13)
    expect(
      orcabRecoveryExtraResources().every((item) => item.to.startsWith('orcab-recovery/'))
    ).toBe(true)
    expect(collectRecoveryPayloadProblems([], { expected: false })).toEqual([])
    const leaked = collectRecoveryPayloadProblems([{ from: 'x', to: 'orcab-recovery/extra.mjs' }], {
      expected: false
    })
    expect(leaked.join(' ')).toContain('must not carry')
    expect(
      config({}).win.extraResources.some((item) => String(item.to).startsWith('orcab-recovery/'))
    ).toBe(false)
  })

  it('fails closed on a renamed executable, protocol or misplaced display name', () => {
    const fork = config({ ORCA_FORK_RELEASE: '1' })
    expect(
      collectInstallerIdentityProblems(
        { ...fork, win: { ...fork.win, executableName: 'Orcab' } },
        { forkRelease: true }
      ).join(' ')
    ).toContain(ORCA_EXECUTABLE)
    expect(collectInstallerIdentityProblems(fork, { forkRelease: false }).join(' ')).toContain(
      'expected Orca'
    )
    expect(
      collectInstallerIdentityProblems(
        { ...fork, protocols: [{ name: 'Orcab', schemes: ['orcab'] }] },
        { forkRelease: true }
      ).join(' ')
    ).toContain('protocol registration')
  })
})
