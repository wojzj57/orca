import { join } from 'node:path'
import { createRecoveryAdapter } from './sqlite-adapter'
import { readSuspensionSentinel } from './suspension'
import { SENTINEL_PROTOCOL_V1, SUSPENSION_RELEASE_FILE } from './startup-suspension'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import type { RecoveryFs, Result, Refused } from './types'

export const OPERATION_FILE = 'orcab-operation.json'

export type Paths = {
  userDataPath: string
  recoveryRoot: string
  orcaHome: string
  fs?: RecoveryFs
}
type Binding = { operationId: string; token: string; expectedBuildId: string }
export type Input = Paths & Binding
export function refuse(detail: string): Refused {
  return { ok: false, reason: 'confirmation_required', detail }
}
export const encode = (value: unknown) => Buffer.from(JSON.stringify(value))
export const digest = (value: unknown) => sha256(encode(value))
export const operationPath = (root: string) => join(root, OPERATION_FILE)
export const releasePath = (root: string) => join(root, SUSPENSION_RELEASE_FILE)
export const valid = (id: string) =>
  typeof id === 'string' && id.length > 0 && id !== SENTINEL_PROTOCOL_V1
export async function read(fs: RecoveryFs, path: string) {
  const info = await fs.lstat(path)
  if (!info) {
    return null
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error('Unsafe recovery control file')
  }
  const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
  if (!isRecord(parsed)) {
    throw new Error('Corrupt recovery control file')
  }
  return parsed
}

export async function recordSuspension(
  input: Input & { sourceBuildId?: string }
): Promise<Result<Binding>> {
  const fs = input.fs ?? createRecoveryAdapter().fs
  const { operationId, token, expectedBuildId, recoveryRoot } = input
  const sentinel = await readSuspensionSentinel(fs, recoveryRoot)
  if (
    !valid(operationId) ||
    !valid(token) ||
    !valid(expectedBuildId) ||
    !sentinel ||
    sentinel.operationId !== operationId ||
    sentinel.token !== token ||
    sentinel.buildId !== expectedBuildId
  ) {
    return refuse('Invalid suspension binding')
  }
  const binding = { operationId, token, expectedBuildId }
  const record = {
    ...binding,
    sourceBuildId: input.sourceBuildId ?? expectedBuildId,
    phase: 'pending',
    sentinelDigest: digest(sentinel)
  }
  if (!(await fs.writeNew(operationPath(recoveryRoot), encode(record)))) {
    return refuse('Unfinished recovery operation')
  }
  return { ok: true, ...binding }
}

export async function bound(fs: RecoveryFs, input: Input) {
  const record = await read(fs, operationPath(input.recoveryRoot))
  const sentinel = await readSuspensionSentinel(fs, input.recoveryRoot)
  if (
    !record ||
    !sentinel ||
    !valid(input.operationId) ||
    !valid(input.token) ||
    !valid(input.expectedBuildId) ||
    record.operationId !== input.operationId ||
    record.token !== input.token ||
    record.expectedBuildId !== input.expectedBuildId ||
    sentinel.operationId !== input.operationId ||
    sentinel.token !== input.token ||
    sentinel.buildId !== input.expectedBuildId ||
    record.sentinelDigest !== digest(sentinel)
  ) {
    return null
  }
  return record
}

export async function markRecoveryWrite(
  input: Input & { intentDigest?: string }
): Promise<Result<Binding>> {
  const fs = input.fs ?? createRecoveryAdapter().fs
  const record = await bound(fs, input)
  if (!record || record.phase !== 'pending' || record.issuance !== undefined) {
    return refuse('Cannot authorize a second write')
  }
  await fs.replace(
    operationPath(input.recoveryRoot),
    encode({ ...record, phase: 'writing', intentDigest: input.intentDigest })
  )
  return {
    ok: true,
    operationId: input.operationId,
    token: input.token,
    expectedBuildId: input.expectedBuildId
  }
}

export async function verifyRecoveryWrite(
  input: Input & { intentDigest: string }
): Promise<Result<Binding>> {
  const fs = input.fs ?? createRecoveryAdapter().fs
  const record = await bound(fs, input)
  if (
    !record ||
    record.phase !== 'writing' ||
    !/^[a-f0-9]{64}$/.test(input.intentDigest) ||
    record.intentDigest !== input.intentDigest
  ) {
    return refuse('Recovery write plan or operation changed')
  }
  return {
    ok: true,
    operationId: input.operationId,
    token: input.token,
    expectedBuildId: input.expectedBuildId
  }
}

export async function ensureArtifact(fs: RecoveryFs, path: string, value: unknown) {
  const current = await read(fs, path)
  if (current) {
    return digest(current) === digest(value)
  }
  return fs.writeNew(path, encode(value))
}

export async function checkCompletedCheckpoint(
  input: Input & { intentDigest: string }
): Promise<{ ok: true } | Refused> {
  const fs = input.fs ?? createRecoveryAdapter().fs
  const record = await bound(fs, input)
  if (
    !record ||
    record.phase !== 'completed' ||
    record.intentDigest !== input.intentDigest ||
    !/^[a-f0-9]{64}$/.test(input.intentDigest)
  ) {
    return refuse('No matching completed recovery.')
  }
  const journal = await read(fs, join(input.recoveryRoot, 'recovery-state.json'))
  if (!journal) {
    const guard = await read(fs, join(input.recoveryRoot, 'registration-guard.json'))
    if (
      !guard?.consumed ||
      guard.phase !== 'ready' ||
      guard.rollback ||
      !isRecord(guard.binding) ||
      guard.binding.operationId !== input.operationId ||
      guard.binding.token !== input.token ||
      guard.installVersion !== input.expectedBuildId ||
      !isRecord(guard.intent) ||
      digest(guard.intent) !== input.intentDigest
    ) {
      return refuse('Missing matching installer completion receipt.')
    }
    return { ok: true }
  }
  if (
    journal?.operationId !== input.operationId ||
    !isRecord(record.issuance) ||
    record.issuance.terminalRequired !== true ||
    (record.terminalDigest !== undefined &&
      !(
        journal.step === 'done' &&
        journal.result === 'in-progress' &&
        journal.targetId === 'official' &&
        record.terminalDigest ===
          digest({ ...journal, result: 'succeeded', publicHandoff: 'verified-offline-v1' })
      )) ||
    !(
      (journal.result === 'in-progress' && journal.step === 'restartcheck') ||
      (journal.step === 'done' &&
        (journal.result === 'in-progress' || journal.result === 'succeeded'))
    ) ||
    !isRecord(journal.attempts) ||
    journal.attempts.switch !== 1 ||
    !isRecord(journal.intent) ||
    digest(journal.intent) !== input.intentDigest
  ) {
    return refuse('Missing matching post-switch checkpoint.')
  }
  return { ok: true }
}

export function matchesJournal(
  record: Record<string, unknown>,
  journal: Record<string, unknown> | null
): boolean {
  if (
    journal &&
    ((record.intentDigest &&
      (!isRecord(journal.intent) ||
        digest(journal.intent) !== record.intentDigest ||
        journal.targetId !== journal.intent.targetId ||
        journal.session !== journal.intent.session ||
        !isRecord(journal.attempts) ||
        journal.attempts.switch !== 1)) ||
      journal.operationId !== record.operationId ||
      journal.result !== (record.phase === 'completed' ? 'succeeded' : 'refused'))
  ) {
    return false
  }
  if (isRecord(record.issuance) && record.issuance.terminalRequired === true) {
    if (!journal || record.terminalDigest !== digest(journal)) {
      return false
    }
  } else if (record.terminalDigest !== undefined || (journal && record.intentDigest)) {
    return false
  }
  return true
}

export function writesMayBeUnfinished(journal: Record<string, unknown>) {
  return (
    journal.step === 'switch' ||
    journal.step === 'restartcheck' ||
    journal.step === 'restoring' ||
    !isRecord(journal.attempts) ||
    journal.attempts.switch !== 0
  )
}

export function issuanceMatches(
  record: Record<string, unknown>,
  release: Record<string, unknown>,
  evidence: Record<string, unknown>
) {
  return !(
    !isRecord(record.issuance) ||
    record.issuance.releaseDigest !== record.releaseDigest ||
    record.issuance.evidenceDigest !== record.evidenceDigest ||
    record.issuance.phase !== record.phase ||
    record.issuance.terminalRequired !== release.terminalRequired ||
    record.issuance.at !== release.issuedAt ||
    record.releaseDigest !== digest(release) ||
    record.evidenceDigest !== digest(evidence)
  )
}
