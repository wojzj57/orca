import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { resolveInstallScenario } from './recovery-evidence.mjs'
import {
  installationBytes,
  matchesManualInstall,
  preserveManualInstall
} from './manual-install-backup.mjs'
import { classifyRegistration, FORK_APP_ID, OFFICIAL_APP_ID } from './windows-install-registry.mjs'

const fork = 'C:\\Programs\\legacy'
const official = 'C:\\Programs\\Orca'

function inventory(other, name = 'Orca', version = '1.4.324-a1') {
  return ['HKCU', 'HKLM'].flatMap((hive) =>
    [OFFICIAL_APP_ID, FORK_APP_ID].map((appId) => {
      const isFork = appId === FORK_APP_ID
      const installLocation = isFork ? fork : other
      return classifyRegistration({
        hive,
        appId,
        ...(hive === 'HKCU' && installLocation
          ? {
              installLocation,
              displayName: isFork ? name : 'Orca',
              displayVersion: isFork ? version : '1.4.321',
              uninstallString: `"${installLocation}\\Uninstall Orca.exe" /currentuser`
            }
          : {})
      })
    })
  )
}

it('only selects the distinct current-user fork for an in-place upgrade', () => {
  const registrations = inventory(official)
  expect(resolveInstallScenario({ registrations, installDir: fork })).toMatchObject({
    ok: true,
    operation: 'upgradeFork',
    legacy: true
  })
  expect(resolveInstallScenario({ registrations, installDir: official }).ok).toBe(false)
  for (const other of [fork, `${fork}\\other`, 'C:\\Programs']) {
    expect(resolveInstallScenario({ registrations: inventory(other), installDir: fork }).ok).toBe(
      false
    )
  }
  expect(
    resolveInstallScenario({
      registrations: inventory(official, 'Orca', '1.4.324-b1'),
      installDir: fork
    }).ok
  ).toBe(false)
  registrations[2].status = 'unknown'
  expect(resolveInstallScenario({ registrations, installDir: fork }).ok).toBe(false)
})

it('stops the old uninstaller from traversing a nested junction into the other installation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orcab-junction-'))
  try {
    const app = join(root, 'fork')
    const other = join(root, 'other')
    await mkdir(app)
    await mkdir(other)
    await symlink(other, join(app, 'resources'), 'junction')
    await expect(installationBytes(app)).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('requires an unchanged source and independent copy bound to the data recovery point', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orcab-manual-')))
  try {
    const installLocation = join(root, 'fork')
    const recovery = join(root, 'recovery')
    await mkdir(recovery)
    await mkdir(join(installLocation, 'resources'), { recursive: true })
    const source = { installLocation, displayVersion: '1.4.324-a1' }
    const point = { id: 'snapshot-1' }
    const file = join(installLocation, 'resources', 'app.asar')
    await writeFile(file, 'old')
    const copy = await preserveManualInstall(recovery, source, point)
    const backup = join(recovery, `manual-${copy.id}`, 'application', 'resources', 'app.asar')
    expect(await matchesManualInstall(recovery, source, point, copy)).toBe(true)
    expect(await matchesManualInstall(recovery, source, { id: 'other' }, copy)).toBe(false)
    await writeFile(file, 'new')
    expect(await readFile(backup, 'utf8')).toBe('old')
    expect(await matchesManualInstall(recovery, source, point, copy)).toBe(false)
    await writeFile(file, 'old')
    await writeFile(backup, 'bad')
    expect(await matchesManualInstall(recovery, source, point, copy)).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
