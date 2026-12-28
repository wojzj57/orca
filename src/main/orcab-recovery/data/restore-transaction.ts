import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { collectInventory, inventoryHash } from './inventory'
import { verifyRecoveryWrite } from './release-issuance'
import { sealManifestPath, verifySeal } from './sealing'
import { sha256 } from './local-recovery-fs'
import { stageSqlite, switchSqlite, undoInterruptedSqlite } from './sqlite-restore'
import { isRecord } from './json-record'
import {
  entryKey,
  copyPath,
  manifestPath,
  readManifest,
  serialize,
  verifyRecoveryPointCopy,
  type RecoveryManifest
} from './recovery-manifest'
import type { RecoveryFs, RestoreInput, Seal } from './types'

export const RESTORE_TRANSACTION_LAYOUT = 'orcab-restore-transaction-v1'

export type RestoreTransaction = {
  layout: typeof RESTORE_TRANSACTION_LAYOUT
  recoveryPointId: string
  sealId: string
  targetBuildId: string
  inventoryHash: string
  phase: 'sealed' | 'writing' | 'committed'
  progressHash?: string
  completed: readonly string[]
  total: number
}

export function restoreTransactionPath(recoveryRoot: string, recoveryPointId: string): string {
  return `${recoveryRoot}/restore-transactions/${recoveryPointId}.json`
}

export function restoreTargets(manifest: RecoveryManifest): RecoveryManifest['entries'] {
  return manifest.entries.filter(
    (entry) =>
      entry.kind !== 'sqlite-wal' && entry.kind !== 'sqlite-shm' && entry.kind !== 'sqlite-journal'
  )
}

export function transactionFor(
  input: RestoreInput,
  manifest: RecoveryManifest,
  sealId: string
): RestoreTransaction {
  return {
    layout: RESTORE_TRANSACTION_LAYOUT,
    recoveryPointId: manifest.id,
    sealId,
    targetBuildId: input.target.buildId,
    inventoryHash: manifest.inventoryHash,
    phase: 'sealed',
    completed: [],
    total: restoreTargets(manifest).length
  }
}

async function readRecord(fs: RecoveryFs, path: string) {
  const info = await fs.lstat(path)
  if (!info?.isFile() || info.isSymbolicLink()) {
    return null
  }
  const value: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
  return isRecord(value) ? value : null
}

function isTransaction(row: unknown): row is RestoreTransaction {
  return (
    isRecord(row) &&
    row.layout === RESTORE_TRANSACTION_LAYOUT &&
    (row.phase === 'sealed' || row.phase === 'writing' || row.phase === 'committed') &&
    Array.isArray(row.completed) &&
    row.completed.every((key) => typeof key === 'string') &&
    typeof row.recoveryPointId === 'string' &&
    typeof row.sealId === 'string' &&
    typeof row.inventoryHash === 'string' &&
    typeof row.targetBuildId === 'string' &&
    typeof row.total === 'number' &&
    Number.isSafeInteger(row.total) &&
    row.total >= 0 &&
    (row.progressHash === undefined || typeof row.progressHash === 'string')
  )
}

export async function readTransaction(
  fs: RecoveryFs,
  path: string
): Promise<RestoreTransaction | null> {
  const record = await readRecord(fs, path).catch(() => null)
  return isTransaction(record) ? record : null
}

export type CommittedRestoreInput = RestoreInput & {
  operationId: string
  targetId: string
  token: string
  intentDigest: string
}

function matches(row: unknown, fields: Record<string, unknown>): row is Record<string, unknown> {
  return (
    isRecord(row) &&
    Object.entries(fields).every(([key, value]) => isDeepStrictEqual(row[key], value))
  )
}

/** Bind the cold call to the same saved intent whose digest the writing operation owns. */
async function committedPlanHash(input: CommittedRestoreInput, seal: Seal) {
  const { fs, recoveryRoot, operationId, targetId, token, intentDigest, target, confirmation } =
    input
  const state = await readRecord(fs, join(recoveryRoot, 'recovery-state.json'))
  if (!state || !isRecord(state.intent) || sha256(serialize(state.intent)) !== intentDigest) {
    return null
  }
  const { intent } = state
  const { paths, session, recoveryPoint, restoreArgs, expectation } = intent
  const { id, manifestPath, inventoryHash: pointInventoryHash } = input.recoveryPoint
  const selected = { id, manifestPath, inventoryHash: pointInventoryHash, verified: true }
  const { buildId } = target
  const kind = targetId === 'official' ? 'officialBaseline' : 'verifiedFork'
  const binding = { operationId, targetId, session, paths, seal, recoveryPoint }
  const checkpoint = { schemaVersion: 1, step: 'restoring', result: 'in-progress' }
  const plan = { differences: input.differences, differencesHash: seal.differenceHash }
  if (
    (targetId !== 'official' && targetId !== 'previousFork') ||
    typeof session !== 'string' ||
    !session ||
    !matches(intent, { operationId, targetId, selection: 'snapshot' }) ||
    !matches(state, { ...binding, ...checkpoint, target: intent.target }) ||
    !matches(state.attempts, { switch: 0 }) ||
    !matches(state.suspension, { token, buildId }) ||
    !matches(state.suspension.preflight, { inventoryHash: input.inventoryHash }) ||
    !matches(paths, { userDataPath: input.userDataPath, orcaHome: input.orcaHome, recoveryRoot }) ||
    !isDeepStrictEqual(paths.extraRoots ?? [], input.extraRoots ?? []) ||
    !matches(intent.target, { id: targetId, kind, version: buildId, verified: true }) ||
    !matches(recoveryPoint, selected) ||
    !matches(expectation, { layout: 'orcab-business-expectation-v1', selection: 'snapshot' }) ||
    typeof expectation.digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(expectation.digest) ||
    !isDeepStrictEqual(intent.seal, seal) ||
    typeof intent.expectedHash !== 'string'
  ) {
    return null
  }
  const confirmed = { snapshotId: id, targetVersion: buildId, explicit: true, sealId: seal.id }
  if (
    !matches(state.compatibility, { ...plan, verdict: input.verdict }) ||
    !matches(state.confirmation, { ...confirmed, ...plan, targetId, required: true }) ||
    state.confirmation.restored === true ||
    !matches(restoreArgs, {
      ...plan,
      operationId,
      paths,
      target,
      suspensionToken: token,
      recoveryPointId: id,
      manifestPath,
      pointInventoryHash,
      inventoryHash: input.inventoryHash,
      newestRecordAt: input.newestRecordAt,
      snapshotIdentityDomains: input.snapshotIdentityDomains,
      verdict: input.verdict,
      restartPermission: input.restartPermission,
      sealId: seal.id,
      seal,
      confirmation,
      noPendingReplay: true,
      verifiedCopy: true,
      writersStopped: true
    }) ||
    !matches(restoreArgs.confirmation, confirmed) ||
    typeof restoreArgs.confirmation.acknowledgedAt !== 'string' ||
    !Number.isFinite(Date.parse(restoreArgs.confirmation.acknowledgedAt))
  ) {
    return null
  }
  const authorized = await verifyRecoveryWrite({ ...input, expectedBuildId: buildId })
  return authorized.ok ? intent.expectedHash : null
}

export async function verifyCommittedTransaction(
  input: CommittedRestoreInput,
  seal: Seal
): Promise<boolean> {
  const { fs, recoveryRoot, recoveryPoint: point } = input
  if (
    !fs.verifySqlite ||
    ![seal.id, point.id].every((id) => /^[a-z0-9_-]+$/i.test(id)) ||
    resolve(point.manifestPath) !== resolve(manifestPath(recoveryRoot, point.id)) ||
    resolve(seal.manifestPath) !== resolve(sealManifestPath(recoveryRoot, seal.id))
  ) {
    return false
  }
  const expected = await committedPlanHash(input, seal)
  const manifest = expected && (await readManifest(fs, point.manifestPath))
  if (
    !manifest ||
    manifest.id !== point.id ||
    manifest.inventoryHash !== point.inventoryHash ||
    (await verifyRecoveryPointCopy(fs, recoveryRoot, manifest)) ||
    (await verifySeal(fs, recoveryRoot, seal))
  ) {
    return false
  }
  // The selected snapshot already folded its WAL. No new sidecars or unplanned files may appear.
  const targets = restoreTargets(manifest)
  const receipt = await readRecord(fs, restoreTransactionPath(recoveryRoot, point.id))
  if (
    !targets.length ||
    inventoryHash(targets) !== expected ||
    !isDeepStrictEqual(receipt, {
      ...transactionFor(input, manifest, seal.id),
      phase: 'committed',
      completed: targets.map(entryKey).sort(),
      progressHash: expected
    })
  ) {
    return false
  }
  const live = await collectInventory(input, fs)
  return live.ok && live.preflight.inventoryHash === expected
}

export async function writeRestoreEntry(
  input: RestoreInput,
  manifest: RecoveryManifest,
  entry: RecoveryManifest['entries'][number],
  transaction: RestoreTransaction,
  path: string
): Promise<string | null> {
  const source = copyPath(input.recoveryRoot, manifest.id, entryKey(entry))
  const target = entrySourcePathFor(input, entry)
  try {
    const bytes = await input.fs.readFile(source)
    if (sha256(bytes) !== entry.sha256) {
      return 'Recovery source changed'
    }
    if (entry.kind === 'sqlite-primary') {
      await switchSqlite(input, entry, target)
    } else {
      const info = await input.fs.lstat(target)
      if (info !== null) {
        if (!info.isFile() || info.isSymbolicLink()) {
          return `Restore destination is not a regular file: ${entry.relativePath}`
        }
        const existing = await input.fs.readFile(target)
        if (sha256(existing) !== entry.sha256) {
          const sealed =
            input.seal &&
            (await input.fs.readFile(
              copyPath(input.recoveryRoot, `sealed/${input.seal.id}`, entryKey(entry))
            ))
          if (!sealed || sha256(existing) !== sha256(sealed)) {
            return `Restore destination changed: ${entry.relativePath}`
          }
          await input.fs.replace(target, bytes)
        }
      } else if (!(await input.fs.writeNew(target, bytes))) {
        return 'Restore destination appeared'
      }
    }
  } catch (error) {
    return String(error)
  }
  const completed = [...transaction.completed, entryKey(entry)].sort()
  const next: RestoreTransaction = {
    ...transaction,
    phase: 'writing',
    completed
  }
  try {
    await input.fs.replace(path, serialize(next))
  } catch (error) {
    return `restore progress could not be persisted: ${String(error)}`
  }
  return null
}

export async function commitTransaction(
  fs: RecoveryFs,
  path: string,
  transaction: RestoreTransaction
): Promise<void> {
  await fs.replace(path, serialize({ ...transaction, phase: 'committed' }))
}

export async function recoverInterruptedSqlite(
  input: RestoreInput,
  manifest: RecoveryManifest,
  transaction: RestoreTransaction
) {
  if (transaction.phase === 'committed') {
    return
  }
  for (const entry of manifest.entries) {
    if (entry.kind === 'sqlite-primary' && !transaction.completed.includes(entryKey(entry))) {
      await undoInterruptedSqlite(input, entry, entrySourcePathFor(input, entry))
    }
  }
}

export async function prepareRestoreTargets(
  input: RestoreInput,
  manifest: RecoveryManifest,
  transaction: RestoreTransaction
) {
  const targets = restoreTargets(manifest)
  const done = new Set(transaction.completed)
  if (
    done.size !== transaction.completed.length ||
    done.size > targets.length ||
    targets.slice(0, done.size).some((entry) => !done.has(entryKey(entry)))
  ) {
    throw new Error('Invalid completed restore prefix')
  }
  for (const entry of targets) {
    const path = entrySourcePathFor(input, entry)
    if (done.has(entryKey(entry))) {
      if (sha256(await input.fs.readFile(path)) !== entry.sha256) {
        throw new Error('Completed destination changed')
      }
    } else if (entry.kind === 'sqlite-primary') {
      await stageSqlite(input, entry, path)
    }
  }
}

function entrySourcePathFor(
  input: RestoreInput,
  entry: RecoveryManifest['entries'][number]
): string {
  const root =
    entry.root === 'orcaHome'
      ? input.orcaHome
      : entry.root === 'extra'
        ? (input.extraRoots?.[entry.rootIndex] ?? '')
        : input.userDataPath
  if (!root) {
    throw new Error('Recovery entry references an unknown root')
  }
  return `${root}/${entry.relativePath}`
}
