import { describe, expect, it } from 'vitest'
import {
  FORK_APP_ID,
  OFFICIAL_APP_ID,
  UNINSTALL_KEY_PREFIX,
  classifyRegistration,
  collectRegistrationProblems,
  expectedDisplayName,
  installModeForHive,
  isDedicatedInstallLocation,
  isForkBuildVersion,
  releaseLane,
  resolveReplacementSource,
  sameInstallLocation,
  uninstallRegistryKey
} from './windows-install-registry.mjs'

const INSTALL_DIR = 'C:\\Users\\tester\\AppData\\Local\\Programs\\Orca'

function registry(hive, appId, overrides = {}) {
  const key = uninstallRegistryKey(appId)
  const name = expectedDisplayName(appId)
  const version = appId === OFFICIAL_APP_ID ? '1.4.319' : '1.4.319-b1'
  return {
    hive,
    appId,
    key,
    status: 'present',
    displayName: name,
    displayVersion: version,
    installLocation: INSTALL_DIR,
    uninstallString: `"${INSTALL_DIR}\\Uninstall Orca.exe"`,
    publisher: appId === OFFICIAL_APP_ID ? 'Lovecast Inc. d/b/a Stably AI' : null,
    lane: releaseLane(version),
    problems: [],
    ...overrides
  }
}

function fullInventory(overrides = []) {
  const entries = []
  for (const hive of ['HKCU', 'HKLM']) {
    for (const appId of [OFFICIAL_APP_ID, FORK_APP_ID]) {
      entries.push(
        registry(hive, appId, {
          status: 'absent',
          displayName: null,
          displayVersion: null,
          installLocation: null,
          uninstallString: null,
          publisher: null,
          lane: null
        })
      )
    }
  }
  for (const override of overrides) {
    const index = entries.findIndex(
      (entry) => entry.hive === override.hive && entry.appId === override.appId
    )
    entries[index] = registry(override.hive, override.appId, override)
  }
  return entries
}

describe('windows install registration', () => {
  it('derives distinct NSIS uninstall keys for the official and fork app ids', () => {
    expect(uninstallRegistryKey(OFFICIAL_APP_ID)).toBe(
      `${UNINSTALL_KEY_PREFIX}2b325ec9-0ed1-575f-ad70-e08307aee879`
    )
    expect(uninstallRegistryKey(FORK_APP_ID)).toBe(
      `${UNINSTALL_KEY_PREFIX}5ecddd99-0232-5c6a-9fed-434ad9439c1e`
    )
    expect(installModeForHive('HKLM')).toBe('all')
    expect(installModeForHive('HKCU')).toBe('current')
    expect(expectedDisplayName(FORK_APP_ID)).toBe('Orcab')
    expect(expectedDisplayName(OFFICIAL_APP_ID)).toBe('Orca')
  })

  it('recognizes release lanes and fork versions without treating a lane as an official version', () => {
    expect(releaseLane('1.4.319')).toBe('official')
    expect(releaseLane('1.4.319-b1')).toBe('b')
    expect(releaseLane('1.4.319-a10')).toBe('a')
    expect(isForkBuildVersion('1.4.319-b1')).toBe(true)
    expect(isForkBuildVersion('1.4.319')).toBe(false)
  })

  it('classifies an unreadable registry value as unknown, never absent', () => {
    expect(
      classifyRegistration({ hive: 'HKCU', appId: OFFICIAL_APP_ID, readError: 'access denied' })
        .status
    ).toBe('unknown')
    expect(classifyRegistration({ hive: 'HKCU', appId: OFFICIAL_APP_ID }).status).toBe('absent')
    expect(
      classifyRegistration({
        hive: 'HKCU',
        appId: OFFICIAL_APP_ID,
        displayName: 'Orca',
        displayVersion: '1.4.319',
        installLocation: INSTALL_DIR,
        uninstallString: `"${INSTALL_DIR}\\Uninstall Orca.exe"`
      }).status
    ).toBe('present')
    expect(
      classifyRegistration({ hive: 'HKCU', appId: OFFICIAL_APP_ID, displayName: 'Orca' }).status
    ).toBe('unknown')
  })

  it('rejects unsafe InstallLocation shapes and normalizes the same location', () => {
    expect(isDedicatedInstallLocation('C:\\')).toBe(false)
    expect(isDedicatedInstallLocation('C:\\Users\\tester')).toBe(true)
    expect(isDedicatedInstallLocation('C:\\Users\\tester\\..\\Windows')).toBe(false)
    expect(sameInstallLocation(`${INSTALL_DIR}\\`, INSTALL_DIR.toLowerCase())).toBe(true)
  })

  it('refuses a twin registration, an incomplete inventory, a renamed key or a mismatched uninstaller', () => {
    expect(
      collectRegistrationProblems({
        registrations: fullInventory([{ hive: 'HKCU', appId: FORK_APP_ID }]),
        installDir: INSTALL_DIR
      })
    ).toEqual([])
    expect(
      collectRegistrationProblems({
        registrations: fullInventory([
          { hive: 'HKCU', appId: FORK_APP_ID },
          { hive: 'HKCU', appId: OFFICIAL_APP_ID }
        ]),
        installDir: INSTALL_DIR
      })
    ).toContain(
      'More than one installation registration is present or unreadable; resolve the twin before switching.'
    )
    expect(
      collectRegistrationProblems({
        registrations: fullInventory().slice(0, 3),
        installDir: INSTALL_DIR
      })
    ).toContain('Registration inventory is incomplete: both hives and both app ids must be read.')
    expect(
      collectRegistrationProblems({
        registrations: fullInventory([{ hive: 'HKCU', appId: FORK_APP_ID, displayName: 'Orca' }]),
        installDir: INSTALL_DIR
      }).join(' ')
    ).toContain('ownership is unclear')
    expect(
      collectRegistrationProblems({
        registrations: fullInventory([
          { hive: 'HKCU', appId: FORK_APP_ID, uninstallString: '"C:\\Other\\Uninstall Orca.exe"' }
        ]),
        installDir: INSTALL_DIR
      }).join(' ')
    ).toContain('does not name its own InstallLocation')
    expect(
      collectRegistrationProblems({
        registrations: fullInventory([{ hive: 'HKCU', appId: FORK_APP_ID }]),
        installDir: INSTALL_DIR,
        runningIdentity: { elevated: true, requestedElevation: false }
      }).join(' ')
    ).toContain('elevated installer cannot rewrite a per-user installation')
  })

  it('only resolves a replacement when exactly one present registration owns the running dir', () => {
    const entries = fullInventory([{ hive: 'HKCU', appId: FORK_APP_ID }])
    expect(resolveReplacementSource(entries, INSTALL_DIR)).toMatchObject({
      appId: FORK_APP_ID,
      hive: 'HKCU',
      installLocation: INSTALL_DIR,
      lane: 'b'
    })
    expect(resolveReplacementSource(entries, 'C:\\Other\\Orca')).toBeNull()
    expect(resolveReplacementSource(fullInventory(), INSTALL_DIR)).toBeNull()
  })
})
