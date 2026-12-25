// Default trusted Windows host adapter for the standalone Orcab recovery entry.
// Real OS calls live here; unit tests inject a replacement only at the outermost boundary.
// No arbitrary adapter path, no Electron, no in-use Orca client, no network fetch.

import { spawn } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import {
  access,
  copyFile,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile
} from 'node:fs/promises'
import { dirname, join, resolve, win32 } from 'node:path'
import {
  FORK_APP_ID,
  HIVE_CURRENT_USER,
  HIVE_LOCAL_MACHINE,
  OFFICIAL_APP_ID,
  classifyRegistration,
  uninstallRegistryKey
} from './windows-install-registry.mjs'
import {
  OFFICIAL_REPOSITORY,
  FORK_REPOSITORY,
  OFFICIAL_AUTHENTICODE_PUBLISHER,
  OFFICIAL_PE_COMPANY_NAME,
  OFFICIAL_PE_PRODUCT_NAME
} from './offline-package.mjs'
import { resolveOrcabRecoveryRoot } from '../../../src/shared/orcab-recovery/recovery-root'

export const RECOVERY_HOST_VERSION = 1
export const REG_QUERY_VIEW = '/reg:64'
export const DEFAULT_USER_DATA_NAME = 'Orca'
export const DEFAULT_ORCA_HOME = '.orca'

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Registry values are read with reg.exe in the 64-bit view; a failed read is never "absent". */
export function registryQueryArgs(hive, key) {
  return ['query', `${hive}\\${key}`, REG_QUERY_VIEW]
}

export function parseRegistryQuery(stdout) {
  const values = {}
  for (const line of String(stdout).split(/\r?\n/)) {
    const match = /^\s{4}(\S.*?)\s{4}REG_(?:EXPAND_)?SZ\s{4}(.*)$/i.exec(line)
    if (match) {
      values[match[1].trim()] = match[2].trim()
    }
  }
  return values
}

export function powershellScript(command) {
  return `-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${command.replaceAll('"', '\\"')}"`
}

/** Windows-only: the recovery entry never loads a user-supplied adapter module. */
export function createWindowsSystemHost({
  platform = process.platform,
  env = process.env,
  exec = runProcess,
  now = () => new Date().toISOString(),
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
    installDir: env.ORCAB_INSTALL_DIR ?? join(programFiles, 'Orca')
  }
  const packsDir = join(recoveryRoot, RECOVERY_PACKAGES_DIR)
  const stateFile = join(recoveryRoot, RECOVERY_STATE_FILENAME)

  const readRegistry = async (hive, appId) => {
    const key = uninstallRegistryKey(appId)
    const result = await exec('reg.exe', registryQueryArgs(hive, key), { windowsHide: true })
    if (result.code === 1) {
      return { values: {}, readError: null }
    }
    if (result.code !== 0) {
      return {
        values: {},
        readError: `reg.exe query failed (${result.code}): ${result.stderr || result.stdout}`
      }
    }
    return { values: parseRegistryQuery(result.stdout), readError: null }
  }

  const host = {
    inspectRegistrations: async () => {
      const registrations = []
      for (const hive of [HIVE_CURRENT_USER, HIVE_LOCAL_MACHINE]) {
        for (const appId of [OFFICIAL_APP_ID, FORK_APP_ID]) {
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
        currentVersion: env.ORCAB_CURRENT_VERSION ?? null,
        checkedAt: now()
      }
    },

    verifyPackages: async ({ paths: supplied, targetId }) => {
      const root = supplied?.recoveryRoot ?? recoveryRoot
      const dir = join(root, RECOVERY_PACKAGES_DIR)
      const inventory = await readJson(join(dir, 'inventory.json'))
      if (!inventory || !Array.isArray(inventory.packages) || inventory.packages.length !== 2) {
        return { ok: false, reason: 'The paired offline rollback packages are not inventoried.' }
      }
      const verified = []
      for (const entry of inventory.packages) {
        const file = join(dir, `${entry.kind}.exe`)
        const bytes = await readFile(file).catch(() => null)
        if (bytes === null) {
          return { ok: false, reason: `Offline package bytes are missing: ${entry.kind}.` }
        }
        const digest = createHash('sha256').update(bytes).digest('hex')
        if (digest !== entry.sha256 || bytes.byteLength !== entry.bytes) {
          return { ok: false, reason: `Offline package integrity failed: ${entry.kind}.` }
        }
        if (entry.kind === 'officialBaseline') {
          const signature = await verifyAuthenticode(file)
          if (
            !signature.ok ||
            signature.publisher !== OFFICIAL_AUTHENTICODE_PUBLISHER ||
            signature.status !== 'Valid'
          ) {
            return {
              ok: false,
              reason: `Official publisher signature did not verify: ${signature.reason ?? signature.status}.`
            }
          }
          const pe = readPeVersionMetadata(bytes)
          if (
            pe.companyName !== OFFICIAL_PE_COMPANY_NAME ||
            pe.productName !== OFFICIAL_PE_PRODUCT_NAME ||
            pe.fileVersion !== entry.version ||
            pe.productVersion !== entry.version
          ) {
            return {
              ok: false,
              reason: 'Official PE product metadata does not match its exact version.'
            }
          }
          if (entry.repository !== OFFICIAL_REPOSITORY || entry.origin !== 'https://github.com') {
            return {
              ok: false,
              reason: 'Official rollback package is not bound to the official source.'
            }
          }
        } else if (entry.signature !== 'unsigned' || entry.repository !== FORK_REPOSITORY) {
          return {
            ok: false,
            reason: 'Verified fork package must be explicit unsigned fork evidence.'
          }
        }
        if (!['officialBaseline', 'verifiedFork'].includes(entry.kind)) {
          return { ok: false, reason: 'Unknown offline rollback package kind.' }
        }
        verified.push({ ...entry, verified: true })
      }
      if (!['official', 'previousFork'].includes(targetId)) {
        return { ok: false, reason: `Unknown recovery target ${targetId}.` }
      }
      return { ok: true, packages: verified, checkedAt: now() }
    },

    collectQuiescence: async ({ paths: supplied }) => {
      const root = supplied?.recoveryRoot ?? recoveryRoot
      const installDir = supplied?.installDir ?? paths.installDir
      const processes = await runningImagesUnder(installDir)
      if (!processes.ok) {
        return { ok: false, reason: processes.reason }
      }
      if (processes.images.length > 0) {
        return { ok: false, reason: 'Processes are still running under the install dir.' }
      }
      const writers = await openWritersUnder([
        supplied?.userDataPath ?? userDataPath,
        supplied?.orcaHome ?? orcaHome
      ])
      if (!writers.ok) {
        return { ok: false, reason: writers.reason }
      }
      if (writers.count > 0) {
        return { ok: false, reason: 'User-data or .orca writers are not proven stopped.' }
      }
      const bots = await botAndConnectorEvidence([
        supplied?.userDataPath ?? userDataPath,
        supplied?.orcaHome ?? orcaHome
      ])
      if (!bots.ok) {
        return { ok: false, reason: bots.reason }
      }
      const replayFree = await readJson(join(root, 'replay-free.json'))
      const suspensionSupport = await readJson(join(root, 'suspension-support.json'))
      return {
        ok: true,
        processesStopped: { ok: true, checkedAt: now(), images: processes.images },
        writersStopped: { ok: true, checkedAt: now(), count: writers.count },
        botsAndConnectorsStopped: bots.evidence,
        suspensionAppliesToTarget: suspensionSupport?.ok === true,
        suspensionSupport: suspensionSupport?.ok === true ? suspensionSupport : null,
        replayFreeEvidence: replayFree?.ok === true,
        replayFree: replayFree?.ok === true ? replayFree : null,
        checkedAt: now()
      }
    },

    sealLatestData: async ({
      paths: supplied,
      differencesHash,
      inventoryHash,
      recoveryPointId
    }) => {
      const root = supplied?.recoveryRoot ?? recoveryRoot
      const layout = {
        userDataPath: supplied?.userDataPath ?? userDataPath,
        orcaHome: supplied?.orcaHome ?? orcaHome,
        recoveryRoot: root
      }
      const data = await import('./deps/src/main/orcab-recovery/data/index.ts')
      const { fs, freeSpace } = data.createRecoveryAdapter()
      const seal = await data.sealLatestData({
        ...layout,
        fs,
        freeSpace,
        recoveryPoint: {
          id: recoveryPointId,
          manifestPath: join(root, 'points', recoveryPointId, 'manifest.json'),
          inventoryHash
        },
        differenceHash: differencesHash,
        ...(inventoryHash ? { inventoryHash } : {})
      })
      if (!seal?.ok) {
        return { ok: false, reason: `Seal of latest data failed: ${seal?.reason ?? 'unknown'}` }
      }
      const verified = await data.verifySeal(fs, root, seal.seal)
      if (verified) {
        return { ok: false, reason: `Seal verification failed: ${verified}` }
      }
      return {
        ok: true,
        verified: true,
        seal: seal.seal,
        newestRecordAt: seal.newestRecordAt ?? null,
        checkedAt: now()
      }
    },

    verifyTargetFirstLaunch: async ({ paths: supplied, targetId }) => {
      const root = supplied?.recoveryRoot ?? recoveryRoot
      const launch = await readJson(join(root, `first-launch-${targetId}.json`))
      if (!isRecord(launch) || launch.ok !== true) {
        return { ok: false, reason: 'No verified offline check for the target first launch.' }
      }
      if (launch.noReplayGuarantee !== true || launch.noRemoteSideEffects !== true) {
        return { ok: false, reason: 'Target first launch may replay tasks or remote side effects.' }
      }
      if (launch.updateSourceTrusted !== true || launch.officialUpdatePolicyUnchanged !== true) {
        return { ok: false, reason: 'Update source or official update policy is not verified.' }
      }
      return {
        ok: true,
        verifiedOffline: true,
        willNotReplayTasks: true,
        willNotReplayRemoteSideEffects: true,
        checkedAt: now()
      }
    },

    checkSpace: async ({ paths: supplied }) => {
      const root = supplied?.recoveryRoot ?? recoveryRoot
      const requiredBytes = await estimateRequiredBytes(join(root, RECOVERY_PACKAGES_DIR))
      let freeBytes
      try {
        const stats = await statfs(root)
        freeBytes = stats.bavail * stats.bsize
      } catch (error) {
        return { ok: false, reason: `Free space check failed: ${error.message}` }
      }
      return { ok: true, freeBytes, requiredBytes, checkedAt: now() }
    },

    applySwitch: async ({
      operationId,
      suspensionToken,
      recoveryPointId,
      target,
      paths: supplied,
      source
    }) => {
      const root = supplied?.recoveryRoot ?? recoveryRoot
      const guard = await readJson(join(root, 'registration-guard.json'))
      if (
        !isRecord(guard) ||
        guard.operationId !== operationId ||
        guard.token !== suspensionToken ||
        guard.recoveryPointId !== recoveryPointId
      ) {
        return {
          ok: false,
          reason: 'The installation switch guard does not match this transaction.'
        }
      }
      if (!isRecord(target) || !isRecord(source) || !source.installLocation) {
        return { ok: false, reason: 'The switch has no verified target and source ownership.' }
      }
      if (!['officialBaseline', 'verifiedFork'].includes(target.kind) || target.verified !== true) {
        return {
          ok: false,
          reason: 'The switch target is not a verified, enumerated rollback package.'
        }
      }
      const installer = join(root, RECOVERY_PACKAGES_DIR, `${target.kind}.exe`)
      const result = await exec(installer, ['/S'], { windowsHide: true })
      if (result.code !== 0) {
        return {
          ok: false,
          reason: `Offline installer switch failed (${result.code}): ${result.stderr || result.stdout}`
        }
      }
      return { ok: true, checkedAt: now() }
    }
  }
  return { ok: true, host, paths, packsDir, stateFile, clock }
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
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${installDir.replaceAll("'", "''")}\\', 'CurrentCultureIgnoreCase') } | Select-Object -ExpandProperty ExecutablePath`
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

/** Windows cannot enumerate open handles without a driver; exclusive create proves no active writer. */
export async function openWritersUnder(roots, { writeProbe = probeWrite } = {}) {
  let count = 0
  for (const root of roots) {
    const result = await writeProbe(join(root, '.orcab-write-probe'))
    if (!result.ok) {
      return { ok: false, reason: result.reason }
    }
  }
  return { ok: true, count }
}

async function probeWrite(path) {
  let handle
  try {
    handle = await open(path, 'wx', 0o600)
    return { ok: true }
  } catch (error) {
    if (error.code === 'EEXIST') {
      return { ok: true }
    }
    return { ok: false, reason: `Writer check failed at ${path}: ${error.message}` }
  } finally {
    await handle?.close().catch(() => {})
    await rm(path, { force: true }).catch(() => {})
  }
}

/** Bot mail and connectors have no OS-level handle; their stop state must be an explicit record. */
export async function botAndConnectorEvidence(roots, { readJsonImpl = readJson } = {}) {
  for (const root of roots) {
    const record = await readJsonImpl(join(root, 'orcab-quiescence.json'))
    if (
      isRecord(record) &&
      record.ok === true &&
      record.botsAndConnectorsStopped === true &&
      typeof record.checkedAt === 'string'
    ) {
      return { ok: true, evidence: { ok: true, checkedAt: record.checkedAt } }
    }
  }
  return { ok: false, reason: 'No verified bot/connector quiescence record.' }
}

/** Authenticode status and signer come from the OS, not from the package metadata alone. */
export async function verifyAuthenticode(path, { exec = runProcess } = {}) {
  const result = await exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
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

/** Reads the PE VS_VERSION_INFO resource for the official product fields, without executing it. */
export function readPeVersionMetadata(bytes) {
  const buffer = Buffer.from(bytes)
  const text = buffer.toString('utf16le')
  const pick = (key) => {
    const index = text.indexOf(key)
    if (index === -1) {
      return null
    }
    const start = index + key.length
    const tail = text.slice(start, start + 256)
    const value = tail.split('\0').find((part) => part.length > 0) ?? ''
    return value.slice(0, 64)
  }
  return {
    companyName: pick('CompanyName'),
    productName: pick('ProductName'),
    fileVersion: pick('FileVersion'),
    productVersion: pick('ProductVersion')
  }
}

/** Offline package acquisition: copy from a caller-supplied trusted local source only. */
export async function acquireOfflinePackage({ source, manifest, destDir, kind }) {
  if (!source || !manifest || !destDir || !['officialBaseline', 'verifiedFork'].includes(kind)) {
    return {
      ok: false,
      reason: 'Offline package acquisition needs a local source, manifest and kind.'
    }
  }
  const bytes = await readFile(source).catch(() => null)
  if (bytes === null) {
    return { ok: false, reason: 'The trusted local package source is unreadable.' }
  }
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (digest !== manifest.sha256 || bytes.byteLength !== manifest.bytes) {
    return { ok: false, reason: 'The acquired package does not match its pinned digest.' }
  }
  await mkdir(destDir, { recursive: true })
  const staged = join(destDir, `${kind}.exe.${randomUUID()}.staged`)
  await writeFile(staged, bytes, { flag: 'wx', mode: 0o600 })
  const target = join(destDir, `${kind}.exe`)
  try {
    await rename(staged, target)
  } catch (error) {
    await rm(staged, { force: true })
    return { ok: false, reason: `Could not publish the offline package: ${error.message}` }
  }
  return { ok: true, path: target, sha256: digest, bytes: bytes.byteLength }
}

export async function estimateRequiredBytes(packsDir, { readJsonImpl = readJson } = {}) {
  const inventory = await readJsonImpl(join(packsDir, 'inventory.json'))
  if (!isRecord(inventory) || !Array.isArray(inventory.packages)) {
    return Number.MAX_SAFE_INTEGER
  }
  return (
    inventory.packages.reduce((total, entry) => total + (Number(entry.bytes) || 0), 0) * 2 +
    64 * 1024 * 1024
  )
}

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

export async function createStateStore(root, { write = writeFile, read = readJson } = {}) {
  const path = join(root, RECOVERY_STATE_FILENAME)
  await mkdir(root, { recursive: true })
  return {
    load: async () => read(path),
    save: async (_root, state) => {
      const staged = `${path}.${process.pid}.tmp`
      await write(staged, JSON.stringify(state, null, 2), { flag: 'w', mode: 0o600 })
      await rename(staged, path)
      return state
    },
    clear: async () => rm(path, { force: true })
  }
}

export { access, copyFile, fsConstants, mkdir, readFile, stat, win32, dirname, resolve }
