import { validAdmission, type StartupAdmission } from './startup-admission'
import { isAbsolute, join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isPathInsideOrEqual } from '../../../shared/file-access/cross-platform-path'
import { resolveOrcabRecoveryRoot } from '../../../shared/orcab-recovery/recovery-root'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { profileStateBackupEntryPath } from '../../persistence/profile-state/backup/profile-state-backup-entry-path'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import { isRecord } from './json-record'
import type { RecoveryFs } from './types'

export type StartupControlSnapshot = {
  active: boolean
  declaredSupport: boolean
  explicitRelease: boolean
  evidenceVerified: boolean
  reasons: readonly string[]
  digest: string
  admission?: StartupAdmission
}

export type StartupControlReader = {
  read(recoveryRoot?: string): StartupControlSnapshot
}

type StartupContext = {
  userDataPath: string
  orcaHome: string
  expectedBuildId: string
}

function failClosed(reason: string, declaredSupport = false): StartupControlSnapshot {
  return {
    active: true,
    declaredSupport,
    explicitRelease: false,
    evidenceVerified: false,
    reasons: [reason],
    digest: ''
  }
}

function snapshot(value: unknown): StartupControlSnapshot {
  if (
    !isRecord(value) ||
    value.ok !== true ||
    (value.disposition !== 'none' &&
      value.disposition !== 'completed' &&
      value.disposition !== 'cancelled')
  ) {
    return failClosed(
      isRecord(value) && typeof value.reason === 'string'
        ? value.reason
        : 'Startup verification failed',
      isRecord(value) && value.declaredSupport === true
    )
  }
  if (
    value.admission !== undefined &&
    (value.disposition !== 'completed' || !validAdmission(value.admission))
  ) {
    return failClosed('Invalid startup admission')
  }
  const settled = value.disposition !== 'none'
  if (settled && (typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest))) {
    return failClosed('Missing startup verification digest')
  }
  return {
    active: settled,
    declaredSupport: settled,
    explicitRelease: settled,
    evidenceVerified: settled,
    reasons: [],
    ...(validAdmission(value.admission) ? { admission: value.admission } : {}),
    digest: typeof value.digest === 'string' ? value.digest : ''
  }
}

function verifyInWorker(
  recoveryRoot: string,
  context: StartupContext
): Promise<StartupControlSnapshot> {
  return new Promise((resolve, reject) => {
    const path = profileStateBackupEntryPath()
    const worker = spawnWorkerThread(path, {
      name: 'orca-profile-state-backup',
      workerData: {
        kind: 'verify-orcab-startup',
        recoveryRoot,
        userDataPath: context.userDataPath,
        orcaHome: context.orcaHome,
        expectedBuildId: context.expectedBuildId
      },
      execArgv: []
    })
    let response: unknown
    const timeout = setTimeout(() => {
      reject(new Error('Startup verification timed out'))
      void worker.terminate().catch(() => {})
    }, 60_000)
    worker.once('message', (message: unknown) => {
      response = message
    })
    worker.once('error', reject)
    worker.once('exit', (code) => {
      clearTimeout(timeout)
      resolve(code === 0 ? snapshot(response) : failClosed('Startup worker did not complete'))
    })
  })
}

let latest: StartupControlReader | undefined

export function isCurrentStartupControl(reader: StartupControlReader): boolean {
  return reader === latest
}

export function startupRecoveryRoot(): string {
  return process.platform === 'win32'
    ? (resolveOrcabRecoveryRoot(process.env) ?? '')
    : getProfileUserDataPath()
}

export async function primeStartupControl(
  fs: RecoveryFs,
  recoveryRoot = startupRecoveryRoot(),
  context?: StartupContext
): Promise<StartupControlReader> {
  let result = failClosed('Startup verification has not completed')
  const reader: StartupControlReader = Object.freeze({
    read: (root = recoveryRoot) =>
      latest === reader && root === recoveryRoot
        ? { ...result }
        : failClosed('Startup verification is stale or for a different recovery root')
  })
  latest = reader
  try {
    const input = context ?? {
      userDataPath: getProfileUserDataPath(),
      orcaHome: join(getAppEnvironment().getPath('home'), '.orca'),
      expectedBuildId: getAppEnvironment().getVersion()
    }
    if (
      !isAbsolute(recoveryRoot) ||
      !isAbsolute(input.userDataPath) ||
      !isAbsolute(input.orcaHome) ||
      !input.expectedBuildId.trim() ||
      (process.platform === 'win32' &&
        [input.userDataPath, input.orcaHome].some(
          (path) =>
            isPathInsideOrEqual(path, recoveryRoot) || isPathInsideOrEqual(recoveryRoot, path)
        ))
    ) {
      result = failClosed('Startup recovery paths or build are unavailable')
      return reader
    }
    const root = await fs.lstat(recoveryRoot)
    if (root && (!root.isDirectory() || root.isSymbolicLink())) {
      result = failClosed('Unsafe startup recovery root')
      return reader
    }
    result = await verifyInWorker(recoveryRoot, input)
    if (
      !result.active &&
      process.platform === 'win32' &&
      root?.mtimeMs !== (await fs.lstat(recoveryRoot))?.mtimeMs
    ) {
      result = failClosed('Recovery root changed during startup verification')
    }
  } catch {
    result = failClosed('Could not verify startup recovery state')
  }
  return reader
}
