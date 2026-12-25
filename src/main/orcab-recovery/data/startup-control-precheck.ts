import { join } from 'node:path'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import { SUSPENSION_VERSION, type RecoveryFs } from './types'
import {
  readStartupSuspension,
  DECLARED_SENTINEL_BUILDS,
  SENTINEL_PROTOCOL_V1,
  SUSPENSION_SENTINEL_FILE,
  SUSPENSION_RELEASE_FILE,
  REPLAY_EVIDENCE_FILE
} from './startup-suspension'

export type StartupControlSnapshot = {
  active: boolean
  declaredSupport: boolean
  explicitRelease: boolean
  evidenceVerified: boolean
  reasons: readonly string[]
  digest: string
}

export type StartupControlReader = {
  read(recoveryRoot?: string): StartupControlSnapshot
}

async function readJson(fs: RecoveryFs, path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function failClosed(reasons: readonly string[]): StartupControlSnapshot {
  return {
    active: true,
    declaredSupport: false,
    explicitRelease: false,
    evidenceVerified: false,
    reasons,
    digest: ''
  }
}

function inactive(): StartupControlSnapshot {
  return {
    active: false,
    declaredSupport: false,
    explicitRelease: false,
    evidenceVerified: false,
    reasons: [],
    digest: ''
  }
}

/** One bounded asynchronous read before startup tasks are admitted; no state is cached past this precheck. */
export async function primeStartupControl(
  fs: RecoveryFs,
  recoveryRoot = getCanonicalUserDataPath()
): Promise<StartupControlReader> {
  const sentinel = await readStartupSuspension(fs, recoveryRoot)
  if (!sentinel.active) {
    return { read: () => inactive() }
  }
  if (sentinel.token === null) {
    return { read: () => failClosed(['suspension sentinel is unreadable']) }
  }
  const declaredSupport = sentinel.declaredSupport
  const sentinelDisk = await readJson(fs, join(recoveryRoot, SUSPENSION_SENTINEL_FILE))
  if (sentinelDisk === null || sentinelDisk.version !== SUSPENSION_VERSION) {
    return { read: () => failClosed(['suspension sentinel is malformed']) }
  }
  const declaredProtocol = sentinelDisk.protocol === SENTINEL_PROTOCOL_V1
  const declaredBuild = DECLARED_SENTINEL_BUILDS.includes(String(sentinelDisk.buildId))
  if (!declaredProtocol && !declaredBuild) {
    return { read: () => failClosed(['suspension sentinel declares no supported build']) }
  }
  const release = await readJson(fs, join(recoveryRoot, SUSPENSION_RELEASE_FILE))
  const released =
    release !== null &&
    release.token === sentinel.token &&
    release.explicit === true &&
    release.declaredProtocol === SENTINEL_PROTOCOL_V1 &&
    release.declaredBuildId === SENTINEL_PROTOCOL_V1
  let evidenceVerified = false
  const reasons: string[] = []
  if (released) {
    const evidence = await readJson(fs, join(recoveryRoot, REPLAY_EVIDENCE_FILE))
    if (evidence === null) {
      reasons.push('offline replay evidence is unreadable')
    } else if (evidence.noPendingReplay !== true) {
      reasons.push('offline replay evidence does not declare no pending replay')
    } else if (release.evidenceDigest !== evidence.digest) {
      reasons.push('release does not bind the offline evidence digest')
    } else {
      evidenceVerified = true
    }
  } else {
    reasons.push('no formally issued release')
  }
  const digest = sha256(
    Buffer.from(JSON.stringify([recoveryRoot, sentinelDisk, release, evidenceVerified]))
  )
  const snapshot: StartupControlSnapshot = {
    active: true,
    declaredSupport,
    explicitRelease: released && evidenceVerified,
    evidenceVerified,
    reasons,
    digest
  }
  return {
    read: (root = recoveryRoot) =>
      root === recoveryRoot
        ? snapshot
        : failClosed(['startup control was primed for a different recovery root'])
  }
}
