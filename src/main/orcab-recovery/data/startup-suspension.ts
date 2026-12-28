import { join } from 'node:path'
import type { RecoveryFs } from './types'
import { isRecord } from './json-record'
import { SUSPENSION_VERSION } from './types'

/** Sentinel protocol version; distinct from any business buildId. */
export const SENTINEL_PROTOCOL_V1 = 'sentinel-v1'

/** Business builds that declare they read the sentinel before catch-up launches. */
export const DECLARED_SENTINEL_BUILDS: readonly string[] = [
  'orcab-recovery-sentinel-v1',
  '1.4.320-orcab',
  'orcab-target'
]

export const SUSPENSION_SENTINEL_FILE = 'orcab-suspension.json'
export const SUSPENSION_RELEASE_FILE = 'orcab-suspension-release.json'
export const REPLAY_EVIDENCE_FILE = 'orcab-no-pending-replay.json'

export type StartupSuspension = {
  active: boolean
  token: string | null
  protocol: string | null
  buildId: string | null
  declaredSupport: boolean
  provesWritersStopped: false
  release: 'explicit' | 'none'
}

/** Asynchronous startup-only read; no synchronous fs on the Electron main / orcad loop. */
export async function readStartupSuspension(
  fs: RecoveryFs,
  recoveryRoot: string
): Promise<StartupSuspension> {
  const path = join(recoveryRoot, SUSPENSION_SENTINEL_FILE)
  const info = await fs.lstat(path).catch(() => null)
  if (info === null) {
    return inactive()
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    return failClosed()
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
  } catch {
    return failClosed()
  }
  if (!isRecord(parsed)) {
    return failClosed()
  }
  if (
    parsed.version !== SUSPENSION_VERSION ||
    typeof parsed.token !== 'string' ||
    typeof parsed.buildId !== 'string' ||
    parsed.scopes !== 'declared-sentinel-v1-only' ||
    parsed.provesWritersStopped !== false ||
    parsed.release !== 'explicit' ||
    typeof parsed.evidenceHash !== 'string'
  ) {
    return failClosed()
  }
  return {
    active: true,
    token: parsed.token,
    protocol: SENTINEL_PROTOCOL_V1,
    buildId: parsed.buildId,
    declaredSupport:
      parsed.protocol === SENTINEL_PROTOCOL_V1 || DECLARED_SENTINEL_BUILDS.includes(parsed.buildId),
    provesWritersStopped: false,
    release: 'explicit'
  }
}

function failClosed(): StartupSuspension {
  return {
    active: true,
    token: null,
    protocol: null,
    buildId: null,
    declaredSupport: false,
    provesWritersStopped: false,
    release: 'explicit'
  }
}

function inactive(): StartupSuspension {
  return {
    active: false,
    token: null,
    protocol: null,
    buildId: null,
    declaredSupport: false,
    provesWritersStopped: false,
    release: 'none'
  }
}
