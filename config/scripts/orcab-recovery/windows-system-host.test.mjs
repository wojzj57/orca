import { describe, expect, it } from 'vitest'
import {
  REG_QUERY_VIEW,
  RECOVERY_ROOT_NAME,
  RECOVERY_PACKAGES_DIR,
  createWindowsSystemHost,
  parseRegistryQuery,
  registryQueryArgs,
  readPeVersionMetadata,
  runningImagesUnder,
  openWritersUnder,
  botAndConnectorEvidence,
  verifyAuthenticode,
  acquireOfflinePackage,
  estimateRequiredBytes,
  createStateStore,
  readJson,
  isElevated
} from './windows-system-host.mjs'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { sizeReport as buildSizeReport } from './build-recovery-runtime.mjs'

const ENV = {
  LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local',
  APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\tester',
  ProgramFiles: 'C:\\Program Files',
  USERNAME: 'tester',
  ORCAB_INSTALL_DIR: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Orca'
}

function host(exec = async () => ({ code: 0, stdout: '', stderr: '' })) {
  return createWindowsSystemHost({ platform: 'win32', env: ENV, exec })
}

describe('default trusted Windows host', () => {
  it('refuses non-Windows and incomplete environment shapes', () => {
    expect(createWindowsSystemHost({ platform: 'linux', env: ENV }).ok).toBe(false)
    expect(createWindowsSystemHost({ platform: 'win32', env: {} }).ok).toBe(false)
    expect(host().ok).toBe(true)
  })

  it('derives registry queries and parses the 64-bit view', () => {
    expect(
      registryQueryArgs(
        'HKCU',
        'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\com.wojzj57.orca'
      )
    ).toEqual([
      'query',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\com.wojzj57.orca',
      REG_QUERY_VIEW
    ])
    expect(
      parseRegistryQuery(
        '    DisplayName    REG_SZ    Orcab\n    DisplayVersion    REG_SZ    1.4.319-b1\n'
      )
    ).toEqual({ DisplayName: 'Orcab', DisplayVersion: '1.4.319-b1' })
  })

  it('places the independent program outside install, user data and update cache', () => {
    const built = host()
    expect(built.paths.recoveryRoot).toBe(
      win32.join(ENV.LOCALAPPDATA, 'Programs', RECOVERY_ROOT_NAME)
    )
    expect(built.packsDir).toBe(join(built.paths.recoveryRoot, RECOVERY_PACKAGES_DIR))
    expect(built.paths.userDataPath).toBe(join(ENV.APPDATA, 'Orca'))
    expect(built.paths.orcaHome).toBe(join(ENV.USERPROFILE, '.orca'))
    expect(built.paths.installDir).not.toBe(built.paths.recoveryRoot)
    expect(isElevated({ ORCAB_ELEVATED: '1' })).toBe(true)
  })

  it('reads all four app-id/hive registrations and treats reg.exe errors as read errors', async () => {
    let calls = 0
    const built = createWindowsSystemHost({
      platform: 'win32',
      env: ENV,
      exec: async () => {
        calls += 1
        return { code: calls === 1 ? 1 : 0, stdout: '', stderr: '' }
      }
    })
    const result = await built.host.inspectRegistrations({ paths: built.paths })
    expect(result.registrations).toHaveLength(4)
    expect(result.registrations.map((entry) => `${entry.hive}|${entry.appId}`)).toEqual([
      'HKCU|com.stablyai.orca',
      'HKCU|com.wojzj57.orca',
      'HKLM|com.stablyai.orca',
      'HKLM|com.wojzj57.orca'
    ])
    const failing = createWindowsSystemHost({
      platform: 'win32',
      env: ENV,
      exec: async () => ({ code: 2, stdout: '', stderr: 'access denied' })
    })
    const denied = await failing.host.inspectRegistrations({ paths: failing.paths })
    expect(denied.registrations.every((entry) => entry.status === 'unknown')).toBe(true)
  })

  it('reads a per-user inventory with a full token only for the verified session owner', async () => {
    async function inspect(authorization, sessionOwner = null) {
      let reads = 0
      const built = createWindowsSystemHost({
        platform: 'win32',
        env: ENV,
        sessionOwner,
        exec: async () => ({
          code: 0,
          stderr: '',
          stdout: JSON.stringify({
            ...authorization,
            ...(reads++ === 0
              ? {
                  InstallLocation: ENV.ORCAB_INSTALL_DIR,
                  DisplayName: 'Orca',
                  DisplayVersion: '1.4.321',
                  UninstallString: `"${ENV.ORCAB_INSTALL_DIR}\\Uninstall Orca.exe" /currentuser`
                }
              : { Absent: true })
          })
        })
      })
      return built.host.inspectRegistrations()
    }

    const sameUser = { Elevated: true, UacDisabled: true, SessionOwnerMatches: true }
    expect(
      (await inspect(sameUser, 'WORKSTATION\\tester')).registrations.map((entry) => entry.status)
    ).toEqual(['present', 'absent', 'absent', 'absent'])
    expect((await inspect({ Elevated: false })).registrations.map((entry) => entry.status)).toEqual(
      ['present', 'absent', 'absent', 'absent']
    )
    for (const [authorization, owner] of [
      [sameUser, null],
      [{ ...sameUser, UacDisabled: false }, 'WORKSTATION\\tester'],
      [{ ...sameUser, SessionOwnerMatches: false }, 'WORKSTATION\\tester'],
      [null, 'WORKSTATION\\tester']
    ]) {
      const blocked = await inspect(authorization, owner)
      expect(blocked.ok).toBe(false)
      expect(blocked.registrations.every((entry) => entry.status === 'unknown')).toBe(true)
    }
  })

  it('scopes process images to the install dir and refuses an unreadable scan', async () => {
    const ok = await runningImagesUnder(ENV.ORCAB_INSTALL_DIR, {
      exec: async () => ({ code: 0, stdout: '', stderr: '' })
    })
    expect(ok).toEqual({ ok: true, images: [] })
    const busy = await runningImagesUnder(ENV.ORCAB_INSTALL_DIR, {
      exec: async () => ({ code: 0, stdout: `${ENV.ORCAB_INSTALL_DIR}\\Orca.exe\r\n`, stderr: '' })
    })
    expect(busy.images).toHaveLength(1)
    const failed = await runningImagesUnder(ENV.ORCAB_INSTALL_DIR, {
      exec: async () => ({ code: 1, stdout: '', stderr: 'denied' })
    })
    expect(failed.ok).toBe(false)
  })

  it('requires explicit bot/connector evidence and a non-destructive writer probe', async () => {
    const writer = await openWritersUnder(['C:\\nonexistent-for-probe'], {
      writeProbe: async () => ({ ok: true })
    })
    expect(writer.ok).toBe(true)
    const blocked = await openWritersUnder(['C:\\nonexistent-for-probe'], {
      writeProbe: async () => ({ ok: false, reason: 'sharing violation' })
    })
    expect(blocked.ok).toBe(false)
    expect((await botAndConnectorEvidence(['C:\\x'], { readJsonImpl: async () => null })).ok).toBe(
      false
    )
    const bots = await botAndConnectorEvidence(['C:\\x'], {
      readJsonImpl: async () => ({
        ok: true,
        botsAndConnectorsStopped: true,
        checkedAt: '2026-12-23T10:00:00.000Z'
      })
    })
    expect(bots.evidence.ok).toBe(true)
  })

  it('reads Authenticode signer and PE metadata without executing the package', async () => {
    const signature = await verifyAuthenticode('C:\\pkg.exe', {
      exec: async () => ({ code: 0, stdout: 'Valid|CN=SignPath Foundation\n', stderr: '' })
    })
    expect(signature).toEqual({ ok: true, status: 'Valid', publisher: 'SignPath Foundation' })
    const bad = await verifyAuthenticode('C:\\pkg.exe', {
      exec: async () => ({ code: 0, stdout: 'UnknownError|CN=Someone\n', stderr: '' })
    })
    expect(bad.ok).toBe(false)
    const text = [
      'CompanyName',
      'stablyai',
      'ProductName',
      'Orca',
      'FileVersion',
      '1.4.319',
      'ProductVersion',
      '1.4.319',
      ''
    ].join('\0')
    const pe = readPeVersionMetadata(Buffer.from(text, 'utf16le'))
    expect(pe.companyName).toBe('stablyai')
    expect(pe.productName).toBe('Orca')
    expect(pe.fileVersion).toBe('1.4.319')
  })

  it('acquires an offline package only from a pinned, digest-verified local source', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orcab-host-test-'))
    try {
      const source = join(root, 'official.exe')
      const bytes = Buffer.from('official-installer-bytes')
      writeFileSync(source, bytes)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const dest = join(root, 'packages')
      expect(
        (
          await acquireOfflinePackage({
            source,
            manifest: { sha256, bytes: bytes.length },
            destDir: dest,
            kind: 'officialBaseline'
          })
        ).ok
      ).toBe(true)
      expect(readFileSync(join(dest, 'officialBaseline.exe'))).toEqual(bytes)
      expect(
        (
          await acquireOfflinePackage({
            source,
            manifest: { sha256: '0'.repeat(64), bytes: bytes.length },
            destDir: dest,
            kind: 'officialBaseline'
          })
        ).ok
      ).toBe(false)
      expect(
        (
          await acquireOfflinePackage({
            source: join(root, 'missing.exe'),
            manifest: { sha256, bytes: bytes.length },
            destDir: dest,
            kind: 'officialBaseline'
          })
        ).ok
      ).toBe(false)
      writeFileSync(
        join(dest, 'inventory.json'),
        JSON.stringify({ packages: [{ bytes: 100 }, { bytes: 200 }] })
      )
      expect(await estimateRequiredBytes(dest)).toBeGreaterThan(64 * 1024 * 1024)
      expect(await estimateRequiredBytes(join(root, 'nothing'))).toBe(Number.MAX_SAFE_INTEGER)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('journals state atomically and reports standalone/upgrade/backup size separately', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orcab-host-state-'))
    try {
      const store = await createStateStore(root)
      expect(await store.load()).toBeNull()
      await store.save(root, { step: 'suspend' })
      expect(await readJson(join(root, 'recovery-state.json'))).toEqual({ step: 'suspend' })
      const report = buildSizeReport({ bytes: 100, packageBytes: 20, compressedBytes: 40 })
      expect(report.standaloneExeBytes).toBe(100)
      expect(report.residentDiskBytes).toBe(120)
      expect(report.upgradePeakBytes).toBe(220)
      expect(report.compressedInstallerDeltaBytes).toBe(40)
      expect(report.backupNote).toContain('separate')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
