import { loadRecoveryState } from './recovery-history.mjs'
// Default trusted Windows host adapter for the standalone Orcab recovery entry.
// Real OS calls live here; unit tests inject a replacement only at the outermost boundary.
// No arbitrary adapter path, no Electron, no in-use Orca client, no network fetch.

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import {
  access,
  copyFile,
  mkdir,
  lstat,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile
} from 'node:fs/promises'
import { dirname, join, resolve, win32 } from 'node:path'
import * as registry from './windows-install-registry.mjs'
import { OFFICIAL_AUTHENTICODE_PUBLISHER } from './offline-package.mjs'
import { resolveOrcabRecoveryRoot } from '../../../src/shared/orcab-recovery/recovery-root.ts'
import * as evidence from './recovery-evidence.mjs'
import { packageStore, estimateRequiredBytes } from './recovery-packages.mjs'
export { acquireOfflinePackage } from './recovery-packages.mjs'

const { classifyRegistration, uninstallRegistryKey } = registry
const { collectRegistrationProblems, sameInstallLocation, resolveReplacementSource } = registry
const { bindSwitchGuard, consumeSwitchGuard, clearGuard, readEvidence, evidenceDigest } = evidence

export const RECOVERY_HOST_VERSION = 1
export const DEFAULT_USER_DATA_NAME = 'Orca'
export const DEFAULT_ORCA_HOME = '.orca'

export {
  parseRegistryQuery,
  registryQueryArgs,
  readPeVersionMetadata,
  REG_QUERY_VIEW
} from './windows-install-registry.mjs'

function quote(value) {
  return `'${value.replaceAll("'", "''")}'`
}

async function powershell(exec, script) {
  return exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ${
        script
      }`
    ],
    { windowsHide: true }
  )
}

const refuse = (reason) => ({ ok: false, reason })

/** Windows-only: the recovery entry never loads a user-supplied adapter module. */
export function createWindowsSystemHost({
  platform = process.platform,
  env = process.env,
  exec = runProcess,
  now = () => new Date().toISOString(),
  adapter,
  clock = () => Date.now()
} = {}) {
  if (platform !== 'win32') {
    return { ok: false, reason: 'The default trusted host adapter requires Windows.' }
  }
  const localAppData = env.LOCALAPPDATA
  const appData = env.APPDATA
  const userProfile = env.USERPROFILE
  if (!localAppData || !appData || !userProfile) {
    return { ok: false, reason: 'LOCALAPPDATA, APPDATA and USERPROFILE must be available.' }
  }
  const userDataPath = join(appData, DEFAULT_USER_DATA_NAME)
  const orcaHome = join(userProfile, DEFAULT_ORCA_HOME)
  const installMode = env.ORCAB_INSTALL_MODE === 'all' ? 'all' : 'current'
  const programFiles = installMode === 'all' ? env.ProgramFiles : localAppData
  if (!programFiles) {
    return { ok: false, reason: 'The installation root cannot be resolved.' }
  }
  const recoveryRoot = resolveOrcabRecoveryRoot(env)
  if (!recoveryRoot) {
    return { ok: false, reason: 'The independent recovery root cannot be resolved.' }
  }
  const paths = {
    recoveryRoot,
    userDataPath,
    orcaHome,
    installDir:
      env.ORCAB_INSTALL_DIR ??
      join(programFiles, ...(installMode === 'all' ? [] : ['Programs']), 'Orca')
  }
  if (
    ![paths.userDataPath, paths.orcaHome, paths.recoveryRoot, paths.installDir].every(
      (p) => /^[a-z]:[\\/]/i.test(p) && !p.split(/[\\/]/).includes('..')
    )
  ) {
    return refuse('Missing absolute Windows recovery paths.')
  }
  const packsDir = join(recoveryRoot, RECOVERY_PACKAGES_DIR)
  const stateFile = join(recoveryRoot, RECOVERY_STATE_FILENAME)

  const store = packageStore({
    root: recoveryRoot,
    readSignature: (file) => verifyAuthenticode(file, { exec }),
    readMetadata: async (file) => {
      const result = await powershell(
        exec,
        `$p=[Diagnostics.FileVersionInfo]::GetVersionInfo(${quote(
          file
        )}); $p | Select-Object CompanyName,ProductName,FileVersion,ProductVersion | ConvertTo-Json -Compress`
      )
      if (result.code !== 0) {
        throw new Error('Unable to verify PE version metadata.')
      }
      const pe = JSON.parse(result.stdout)
      return {
        companyName: pe.CompanyName,
        productName: pe.ProductName,
        fileVersion: pe.FileVersion,
        productVersion: pe.ProductVersion
      }
    }
  })
  const readRegistry = async (hive, appId) => {
    const root = hive === 'HKCU' ? 'CurrentUser' : 'LocalMachine'
    const result = await powershell(
      exec,
      [
        `$base=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::${
          root
        }, [Microsoft.Win32.RegistryView]::Registry64)`,
        `$location=$base.OpenSubKey(${quote(`Software\\${registry.INSTALL_GUID[appId]}`)})`,
        `$uninstall=$base.OpenSubKey(${quote(uninstallRegistryKey(appId))})`,
        'if(!$location -and !$uninstall){Write-Output "null";exit 0}',
        'if(!$location -or !$uninstall){throw "Incomplete registration"}',
        '$id=[Security.Principal.WindowsIdentity]::GetCurrent()',
        '$elevated=([Security.Principal.WindowsPrincipal]::new($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
        "@{InstallLocation=$location.GetValue('InstallLocation');DisplayName=$uninstall.GetValue('DisplayName');DisplayVersion=$uninstall.GetValue('DisplayVersion');UninstallString=$uninstall.GetValue('UninstallString');Publisher=$uninstall.GetValue('Publisher');Elevated=$elevated} | ConvertTo-Json -Compress"
      ].join('; ')
    )
    if (result.code !== 0) {
      return { values: {}, readError: result.stderr || 'Registry read failed.' }
    }
    try {
      const values = JSON.parse(result.stdout)
      if (values === null) {
        return { values: {}, readError: null }
      }
      if (!values.InstallLocation || values.Elevated !== false) {
        throw new Error('Unresolved registration or elevation.')
      }
      return { values, readError: null }
    } catch (error) {
      return { values: {}, readError: error.message }
    }
  }
  const host = {
    store,
    async ownerExited(pid) {
      if (!Number.isSafeInteger(pid) || pid <= 0) {
        return false
      }
      const result = await powershell(
        exec,
        `if(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'){Write-Output 'active'}else{Write-Output 'gone'}`
      )
      return result.code === 0 && result.stdout.trim() === 'gone'
    },
    inspectRegistrations: async () => {
      const registrations = []
      for (const hive of [registry.HIVE_CURRENT_USER, registry.HIVE_LOCAL_MACHINE]) {
        for (const appId of [registry.OFFICIAL_APP_ID, registry.FORK_APP_ID]) {
          const { values, readError } = await readRegistry(hive, appId)
          registrations.push(
            classifyRegistration({
              hive,
              appId,
              displayName: values.DisplayName ?? null,
              displayVersion: values.DisplayVersion ?? null,
              installLocation: values.InstallLocation ?? null,
              uninstallString: values.UninstallString ?? null,
              publisher: values.Publisher ?? null,
              readError
            })
          )
        }
      }
      const present = registrations.find((entry) => entry.status === 'present')
      if (present && !env.ORCAB_INSTALL_DIR) {
        paths.installDir = present.installLocation
      }
      return {
        ok: true,
        registrations,
        installDir: paths.installDir ?? present?.installLocation ?? null,
        runningIdentity: {
          userName: env.USERNAME ?? null,
          elevated: isElevated(env),
          requestedElevation: env.ORCAB_REQUESTED_ELEVATION === '1',
          installMode
        },
        currentVersion: present?.displayVersion ?? null,
        checkedAt: now()
      }
    },

    verifyPackages: store.verifyPackages,
    ...createInstallChecks(exec)
  }
  Object.assign(host, createRecoveryPreflight(host, paths, recoveryRoot, adapter, now))
  Object.assign(host, createSwitchOperations(host, store, recoveryRoot, exec, now))
  return { ok: true, host, paths, packsDir, stateFile, clock }
}

function createInstallChecks(exec) {
  return {
    async checkDirectory({ registration, installDir, scenario }) {
      if (!sameInstallLocation(installDir, registration.installDir) && scenario.destructive) {
        return refuse('The chosen directory is not owned by this install.')
      }
      for (let dir = installDir; dir !== dirname(dir); dir = dirname(dir)) {
        const info = await lstat(dir).catch((error) => {
          if (error.code !== 'ENOENT') {
            throw error
          }
        })
        if (info && (!info.isDirectory() || info.isSymbolicLink())) {
          return refuse('Unsafe installation path.')
        }
      }
      if (!scenario.destructive) {
        const files = await readdir(installDir).catch((error) => {
          if (error.code === 'ENOENT') {
            return []
          }
          throw error
        })
        return files.length ? refuse('Fresh installation directory is not empty.') : { ok: true }
      }
      const uninstaller = join(installDir, 'Uninstall Orca.exe')
      const info = await lstat(uninstaller).catch(() => null)
      if (!info?.isFile() || info.isSymbolicLink()) {
        return refuse('Missing or unsafe uninstaller.')
      }
      if (scenario.operation === 'replaceOfficial') {
        const signature = await verifyAuthenticode(uninstaller, { exec })
        if (!signature.ok || signature.publisher !== OFFICIAL_AUTHENTICODE_PUBLISHER) {
          return refuse('Untrusted official uninstaller.')
        }
      }
      return { ok: true }
    },
    async checkWriters(supplied) {
      const images = await runningImagesUnder(supplied.installDir, { exec })
      if (!images.ok || images.images.length) {
        return refuse('Orca or a background process is active or unreadable.')
      }
      const writers = await openWritersUnder([supplied.userDataPath, supplied.orcaHome], { exec })
      if (!writers.ok) {
        return writers
      }
      return { ok: true, images, writers }
    }
  }
}

function createRecoveryPreflight(host, paths, recoveryRoot, adapter, now) {
  return {
    async collectQuiescence({ paths: supplied = paths, targetId, packages }) {
      const idle = await host.checkWriters(supplied)
      if (!idle.ok) {
        return idle
      }
      const { images, writers } = idle
      if (!adapter?.inspectLive) {
        return refuse('No production inventory adapter.')
      }
      const live = await adapter.inspectLive({ paths: supplied })
      if (!live.ok) {
        return refuse(live.detail ?? live.reason)
      }
      const result = {
        ok: true,
        checkedAt: now(),
        inventoryHash: live.inventoryHash,
        processesStopped: { ...images, checkedAt: now() },
        writersStopped: { ...writers, checkedAt: now() },
        botsAndConnectorsStopped: { ok: true, checkedAt: now(), findings: live.findings }
      }
      if (!targetId) {
        return result
      }
      const pkg = packages?.find(
        (p) => p.kind === (targetId === 'official' ? 'officialBaseline' : 'verifiedFork')
      )
      if (!pkg?.point || !pkg.verified) {
        return refuse('No paired copy for this target.')
      }
      const copy = await adapter.inspectCopy({ paths: supplied, recoveryPoint: pkg.point })
      if (!copy.ok) {
        return refuse(copy.detail ?? copy.reason)
      }
      const support = targetId === 'previousFork' && pkg.protocol === 'sentinel-v1'
      return {
        ...result,
        replayFreeEvidence: true,
        replayFree: { ok: true, snapshotId: pkg.point.id, findings: copy.findings },
        suspensionAppliesToTarget: support,
        suspensionSupport: support
          ? { ok: true, scopesDeclaredSupport: true, buildId: pkg.version }
          : null
      }
    },
    async sealLatestData({ paths: supplied, recoveryPointId, differencesHash, inventoryHash }) {
      return adapter.sealLatestData({
        ...supplied,
        recoveryPoint: { id: recoveryPointId },
        differenceHash: differencesHash,
        inventoryHash
      })
    },
    async verifyTargetFirstLaunch({ targetId, packages, quiescence }) {
      const target = packages?.find(
        (p) => p.kind === (targetId === 'official' ? 'officialBaseline' : 'verifiedFork')
      )
      if (
        !target?.verified ||
        !quiescence?.ok ||
        !target.point ||
        target.point.id !== quiescence.replayFree?.snapshotId ||
        !quiescence.replayFreeEvidence ||
        (targetId === 'previousFork' && !quiescence.suspensionAppliesToTarget)
      ) {
        return refuse('Missing target-bound offline first launch evidence.')
      }
      return {
        ok: true,
        verifiedOffline: true,
        willNotReplayTasks: true,
        willNotReplayRemoteSideEffects: true,
        checkedAt: now(),
        snapshotId: target.point.id,
        sha256: target.sha256
      }
    },

    checkSpace: async ({ paths: supplied, packages }) => {
      const root = supplied?.recoveryRoot ?? recoveryRoot
      const requiredBytes = await estimateRequiredBytes(
        join(root, RECOVERY_PACKAGES_DIR),
        packages ? { readJsonImpl: async () => ({ packages }) } : undefined
      )
      let freeBytes
      try {
        const stats = await statfs(root)
        freeBytes = stats.bavail * stats.bsize
      } catch (error) {
        return { ok: false, reason: `Free space check failed: ${error.message}` }
      }
      return { ok: true, freeBytes, requiredBytes, checkedAt: now() }
    }
  }
}

function createSwitchOperations(host, store, recoveryRoot, exec, now) {
  return {
    async uninstallOwned(source) {
      const checked = await host.inspectRegistrations()
      const owner = resolveReplacementSource(checked.registrations, source.installLocation)
      if (
        !owner ||
        owner.hive !== 'HKCU' ||
        evidenceDigest(owner) !== evidenceDigest(source) ||
        collectRegistrationProblems(checked).length
      ) {
        return refuse('Registration changed before removal.')
      }
      const location = owner.installLocation
      const verified = await host.checkDirectory({
        registration: checked,
        installDir: location,
        scenario: {
          destructive: true,
          operation: owner.appId === registry.OFFICIAL_APP_ID ? 'replaceOfficial' : 'upgradeFork'
        }
      })
      if (!verified.ok) {
        return verified
      }
      const staged = join(recoveryRoot, `${randomUUID()}.exe`)
      await copyFile(join(location, 'Uninstall Orca.exe'), staged, fsConstants.COPYFILE_EXCL)
      try {
        const result = await exec(
          staged,
          ['/S', '/KEEP_APP_DATA', '/currentuser', '--updated', `_?=${location}`],
          { windowsHide: true }
        )
        const after = await host.inspectRegistrations()
        return result.code === 0 && after.registrations.every((r) => r.status === 'absent')
          ? { ok: true }
          : refuse('Owned uninstall did not complete.')
      } finally {
        await rm(staged, { force: true })
      }
    },
    async applySwitch(input) {
      const { target, source } = input
      const registration = await host.inspectRegistrations()
      const owner = resolveReplacementSource(registration.registrations, source.installLocation)
      if (
        !owner ||
        owner.appId !== registry.FORK_APP_ID ||
        owner.hive !== 'HKCU' ||
        evidenceDigest(owner) !== evidenceDigest(source) ||
        collectRegistrationProblems(registration).length
      ) {
        return refuse('Owner changed before recovery.')
      }
      const verified = await store.verifyPackages({ targetId: target.id })
      const pkg = verified.packages?.find((entry) => entry.kind === target.kind)
      if (
        !verified.ok ||
        !pkg ||
        pkg.sha256 !== target.sha256 ||
        pkg.point.id !== input.recoveryPointId
      ) {
        return refuse('Rollback package changed.')
      }
      const quiet = await host.collectQuiescence({
        targetId: target.id,
        packages: verified.packages
      })
      if (!quiet.ok || quiet.inventoryHash !== input.expectedHash) {
        return refuse('Business state changed before switch.')
      }
      const bound = bindSwitchGuard(input)
      if (!bound.ok) {
        return bound
      }
      const guard = consumeSwitchGuard(input)
      if (!guard.ok) {
        return guard
      }
      if (target.id === 'official') {
        const removed = await host.uninstallOwned(source)
        if (!removed.ok) {
          return removed
        }
      }
      const result = await exec(store.fileFor(pkg), ['/S', `/D=${source.installLocation}`], {
        windowsHide: true
      })
      if (result.code !== 0) {
        return refuse('Offline installer switch failed.')
      }
      const after = await host.inspectRegistrations()
      const installed = resolveReplacementSource(after.registrations, source.installLocation)
      if (
        collectRegistrationProblems(after).length ||
        installed?.appId !== target.product ||
        installed?.displayVersion !== target.version
      ) {
        return refuse('Target registration was not verified.')
      }
      const identity = await store.verifyInstalled({
        installDir: source.installLocation,
        version: target.version,
        kind: target.kind
      })
      if (!identity.ok) {
        return identity
      }
      clearGuard(bound.file, bound.guard.id)
      if (readEvidence(`${bound.file}.child`)?.id === bound.guard.id) {
        await rm(`${bound.file}.child`)
      }
      return { ok: true, checkedAt: now() }
    }
  }
}

export const RECOVERY_ROOT_NAME = 'OrcabRecovery'
export const RECOVERY_PACKAGES_DIR = 'packages'
export const RECOVERY_STATE_FILENAME = 'recovery-state.json'

export function isElevated(env) {
  return env.ORCAB_ELEVATED === '1'
}

/** A process image under InstallLocation is a real writer; never sweep by bare image name. */
export async function runningImagesUnder(installDir, { exec = runProcess } = {}) {
  if (typeof installDir !== 'string' || installDir.length === 0) {
    return { ok: false, reason: 'No install dir to scope the process scan.' }
  }
  const result = await exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('Orca.exe','orcad.exe','orca-terminal-daemon.exe','orca-agent-hook.exe') -or ($_.ExecutablePath -and $_.ExecutablePath.StartsWith('${installDir.replaceAll("'", "''")}\\', 'OrdinalIgnoreCase')) } | Select-Object -ExpandProperty ProcessId`
    ],
    { windowsHide: true }
  )
  if (result.code !== 0) {
    return {
      ok: false,
      reason: `Process scan failed (${result.code}): ${result.stderr || result.stdout}`
    }
  }
  return {
    ok: true,
    images: result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  }
}

export async function openWritersUnder(roots, { writeProbe, exec = runProcess } = {}) {
  for (const root of roots) {
    if (writeProbe) {
      const result = await writeProbe(root)
      if (!result.ok) {
        return result
      }
      continue
    }
    const result = await powershell(
      exec,
      [
        `$root=${quote(root)}`,
        'if(Test-Path -LiteralPath $root){Get-ChildItem -LiteralPath $root -File -Force -Recurse | ForEach-Object {',
        'if($_.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Reparse point"}',
        '$handle=[IO.File]::Open($_.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$handle.Dispose()',
        '}}'
      ].join('\n')
    )
    if (result.code !== 0) {
      return refuse('Exclusive writer check failed.')
    }
  }
  return { ok: true, count: 0 }
}

export { botAndConnectorEvidence } from './recovery-evidence.mjs'

/** Authenticode status and signer come from the OS, not from the package metadata alone. */
export async function verifyAuthenticode(path, { exec = runProcess } = {}) {
  const result = await exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$s = Get-AuthenticodeSignature -LiteralPath '${path.replaceAll("'", "''")}'; Write-Output ($s.Status.ToString() + '|' + ($s.SignerCertificate.Subject -split ',')[0])`
    ],
    { windowsHide: true }
  )
  if (result.code !== 0) {
    return { ok: false, reason: `Authenticode check failed: ${result.stderr || result.stdout}` }
  }
  const [status, subject] = result.stdout.trim().split('|')
  return { ok: status === 'Valid', status, publisher: subject?.replace(/^CN\s*=\s*/i, '') ?? null }
}

export { estimateRequiredBytes }

export async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** Bounded child process: no shell, hidden window, no inherited cwd-side code. */
export function runProcess(program, args, { windowsHide = true, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      windowsHide,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: error.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

export async function createStateStore(root, options = {}) {
  const { write = writeFile, read = readEvidence, inspectTerminal } = options
  const path = join(root, RECOVERY_STATE_FILENAME)
  return {
    load: () => loadRecoveryState(root, path, read, inspectTerminal),
    save: async (_root, state) => {
      await mkdir(root, { recursive: true })
      const staged = `${path}.${randomUUID()}.tmp`
      await write(staged, JSON.stringify(state, null, 2), { flag: 'w', mode: 0o600 })
      await rename(staged, path)
      return state
    },
    clear: async () => rm(path, { force: true })
  }
}

export { access, copyFile, fsConstants, mkdir, readFile, stat, win32, dirname, resolve }
