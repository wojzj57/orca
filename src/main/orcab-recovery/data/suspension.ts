import { safeChild, sha256, isRecord } from './local-recovery-fs'
import { SUSPENSION_VERSION, type RecoveryFs, type SuspensionHandle } from './types'

export const SUSPENSION_SENTINEL = 'orcab-suspension.json'

export type SuspensionSentinel = {
  version: typeof SUSPENSION_VERSION
  token: string
  operationId?: string
  buildId: string
  protocol: 'sentinel-v1'
  createdAt: number
  /** Only declared-support builds may be constrained by this sentinel. */
  scopes: 'declared-sentinel-v1-only'
  /** A sentinel never proves external writers, bot mail or connectors stopped. */
  provesWritersStopped: false
  /** No automatic unpause: release is explicit after post-startup verification. */
  release: 'explicit'
  /** Hash of the offline check results that authorized the switch. */
  evidenceHash: string
}

export function suspensionSentinelPath(recoveryRoot: string): string {
  return safeChild(recoveryRoot, SUSPENSION_SENTINEL)
}

export function createSuspensionHandle(input: {
  buildId?: string
  token: string
  recoveryRoot?: string
}): SuspensionHandle {
  return {
    version: SUSPENSION_VERSION,
    token: input.token,
    buildId: input.buildId ?? null,
    scopesDeclaredSupport: input.buildId !== undefined,
    provesWritersStopped: false,
    ...(input.buildId !== undefined && input.recoveryRoot !== undefined
      ? { sentinelPath: suspensionSentinelPath(input.recoveryRoot) }
      : {})
  }
}

export async function writeSuspensionSentinel(
  fs: RecoveryFs,
  recoveryRoot: string,
  input: {
    buildId: string
    token: string
    createdAt: number
    evidenceHash: string
    operationId?: string
  }
): Promise<void> {
  const sentinel: SuspensionSentinel = {
    version: SUSPENSION_VERSION,
    token: input.token,
    operationId: input.operationId,
    buildId: input.buildId,
    protocol: 'sentinel-v1',
    createdAt: input.createdAt,
    scopes: 'declared-sentinel-v1-only',
    provesWritersStopped: false,
    release: 'explicit',
    evidenceHash: input.evidenceHash
  }
  const path = suspensionSentinelPath(recoveryRoot)
  await fs.mkdirp(recoveryRoot)
  if (!(await fs.writeNew(path, Buffer.from(JSON.stringify(sentinel))))) {
    throw new Error('Suspension sentinel already exists')
  }
}

export async function readSuspensionSentinel(
  fs: RecoveryFs,
  recoveryRoot: string
): Promise<SuspensionSentinel | null> {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(await fs.readFile(suspensionSentinelPath(recoveryRoot))).toString('utf8')
    )
    if (
      !isRecord(parsed) ||
      parsed.version !== SUSPENSION_VERSION ||
      typeof parsed.token !== 'string' ||
      typeof parsed.buildId !== 'string' ||
      parsed.protocol !== 'sentinel-v1' ||
      typeof parsed.createdAt !== 'number' ||
      parsed.scopes !== 'declared-sentinel-v1-only' ||
      parsed.provesWritersStopped !== false ||
      parsed.release !== 'explicit' ||
      typeof parsed.evidenceHash !== 'string'
    ) {
      return null
    }
    return {
      version: SUSPENSION_VERSION,
      token: parsed.token,
      operationId: typeof parsed.operationId === 'string' ? parsed.operationId : undefined,
      buildId: parsed.buildId,
      protocol: 'sentinel-v1',
      createdAt: parsed.createdAt,
      scopes: 'declared-sentinel-v1-only',
      provesWritersStopped: false,
      release: 'explicit',
      evidenceHash: parsed.evidenceHash
    }
  } catch {
    return null
  }
}

export function suspensionEvidenceHash(input: {
  ownershipResolved: boolean
  writersStopped: boolean
  inventoryHash: string
  noReplayGuarantee: boolean
  buildId?: string
}): string {
  return sha256(
    Buffer.from(
      JSON.stringify([
        input.ownershipResolved,
        input.writersStopped,
        input.inventoryHash,
        input.noReplayGuarantee,
        input.buildId ?? ''
      ])
    )
  )
}
