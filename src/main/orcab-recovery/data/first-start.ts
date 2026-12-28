import { randomBytes } from 'node:crypto'
import { admissionFile, validAdmission } from './startup-admission'
import { join, relative } from 'node:path'
import { isRecord } from './json-record'
import { digest, encode, operationPath, read, type Paths } from './release-checkpoint'
import { manifestPath, readManifest, toRecoveryPoint } from './recovery-manifest'
import { replayEvidencePath, verifyNoPendingReplay } from './replay-evidence'
import { verifyAfterRestart } from './restart-verification'
import { createSuspensionHandle } from './suspension'
import type { RecoveryFs, Seal } from './types'

function validSeal(value: unknown): value is Seal {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.manifestPath === 'string' &&
    typeof value.inventoryHash === 'string' &&
    typeof value.differenceHash === 'string' &&
    typeof value.createdAt === 'number' &&
    typeof value.entryCount === 'number'
  )
}

export async function startupAlreadyAccepted(
  fs: RecoveryFs,
  root: string,
  record: Record<string, unknown>
) {
  if (!record.terminalDigest || typeof record.operationId !== 'string') {
    return false
  }
  const journal = await read(fs, join(root, 'recovery-state.json'))
  if (
    !journal ||
    digest(journal) !== record.terminalDigest ||
    !isRecord(journal.intent) ||
    !isRecord(journal.intent.recoveryPoint)
  ) {
    return false
  }
  const point = journal.intent.recoveryPoint.id
  if (typeof point !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(point)) {
    return false
  }
  const key = digest(record.operationId).slice(0, 20)
  for (const path of [join(root, 'points'), join(root, 'points', point)]) {
    const info = await fs.lstat(path)
    if (!info?.isDirectory() || info.isSymbolicLink()) {
      return false
    }
  }
  const accepted = await read(fs, admissionFile(root, point, key))
  if (!accepted) {
    return false
  }
  if (
    !validAdmission(accepted) ||
    accepted.point !== point ||
    accepted.key !== key ||
    accepted.journal !== record.terminalDigest ||
    accepted.operation !== digest(record)
  ) {
    throw new Error('Conflicting startup handoff.')
  }
  return true
}
export async function verifyFirstStart(input: Paths & { fs: RecoveryFs; expectedBuildId: string }) {
  const { fs, recoveryRoot, expectedBuildId } = input
  const journal = await read(fs, join(recoveryRoot, 'recovery-state.json'))
  const record = await read(fs, operationPath(recoveryRoot))
  if (!journal || !record || !record.terminalDigest || record.terminalDigest !== digest(journal)) {
    return false
  }
  const { intent } = journal
  if (
    !isRecord(intent) ||
    !isRecord(intent.recoveryPoint) ||
    !isRecord(intent.paths) ||
    !isRecord(intent.target) ||
    intent.target.version !== expectedBuildId ||
    !validSeal(intent.seal) ||
    typeof intent.operationId !== 'string' ||
    typeof record.token !== 'string' ||
    intent.operationId !== record.operationId ||
    typeof intent.recoveryPoint.id !== 'string' ||
    !/^[a-z0-9_-]+$/i.test(intent.recoveryPoint.id) ||
    (intent.selection !== 'latest' && intent.selection !== 'snapshot') ||
    (intent.targetId !== 'official' && intent.targetId !== 'previousFork') ||
    record.intentDigest !== digest(intent)
  ) {
    return false
  }
  const { paths, seal, recoveryPoint: point } = intent
  for (const name of ['userDataPath', 'orcaHome', 'recoveryRoot'] as const) {
    if (typeof paths[name] !== 'string' || relative(input[name], paths[name]) !== '') {
      return false
    }
  }
  const location = join(recoveryRoot, 'points', intent.recoveryPoint.id)
  for (const path of [join(recoveryRoot, 'points'), location]) {
    const info = await fs.lstat(path)
    if (!info?.isDirectory() || info.isSymbolicLink()) {
      return false
    }
  }
  if (await startupAlreadyAccepted(fs, recoveryRoot, record)) {
    return true
  }
  const file = manifestPath(recoveryRoot, intent.recoveryPoint.id)
  const manifest = await readManifest(fs, file)
  if (
    !manifest ||
    manifest.id !== point.id ||
    file !== point.manifestPath ||
    manifest.inventoryHash !== point.inventoryHash
  ) {
    return false
  }
  const replay = await verifyNoPendingReplay(input, replayEvidencePath(recoveryRoot))
  const check = await verifyAfterRestart({
    ...input,
    userDataPath: String(paths.userDataPath),
    orcaHome: String(paths.orcaHome),
    operationId: intent.operationId,
    targetId: intent.targetId,
    selection: intent.selection,
    seal,
    recoveryPoint: toRecoveryPoint(recoveryRoot, manifest),
    expectation: intent.expectation,
    suspension: createSuspensionHandle({
      buildId: expectedBuildId,
      token: record.token,
      recoveryRoot
    }),
    businessChecks: [{ name: 'first-start-replay', passed: replay.ok }]
  })
  if (
    check.verdict !== 'consistent' ||
    check.checks.filter((row) => row.name === 'live-business-state' && row.passed).length !== 1 ||
    !(await verifyNoPendingReplay(input, replayEvidencePath(recoveryRoot))).ok
  ) {
    return false
  }
  const nonce = randomBytes(10).toString('hex')
  const ticket = {
    point: intent.recoveryPoint.id,
    nonce,
    key: digest(intent.operationId).slice(0, 20),
    journal: record.terminalDigest,
    operation: digest(record)
  }
  const prepared = join(location, `start-${nonce}.json`)
  if (
    !validAdmission(ticket) ||
    !(await fs.writeNew(prepared, encode(ticket))) ||
    digest(await read(fs, prepared)) !== digest(ticket)
  ) {
    return false
  }
  return ticket
}
