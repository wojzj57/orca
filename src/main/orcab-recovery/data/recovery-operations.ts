import { join } from 'node:path'
import { clockOf } from './local-recovery-fs'
import { recordSuspension } from './release-issuance'
import { admittedRestart, verifyConfirmation } from './compatibility'
import {
  restoreTransactionPath,
  verifyCommittedTransaction,
  type CommittedRestoreInput,
  type RestoreTransaction,
  recoverInterruptedSqlite,
  prepareRestoreTargets,
  restoreTargets,
  transactionFor,
  readTransaction,
  writeRestoreEntry,
  commitTransaction
} from './restore-transaction'
import { collectInventory, inventoryHash, refused } from './inventory'
import {
  type RecoveryManifest,
  entryKey,
  readManifest,
  serialize,
  verifyRecoveryPointCopy
} from './recovery-manifest'
import { sealLatestData, verifySeal } from './sealing'
import {
  createSuspensionHandle,
  suspensionEvidenceHash,
  writeSuspensionSentinel,
  readSuspensionSentinel
} from './suspension'
import type {
  InventoryEntry,
  PrecheckInput,
  PrecheckOk,
  RecoveryPoint,
  RestoreInput,
  RestoreOk,
  Result,
  Seal,
  SealInput,
  SealOk
} from './types'

export async function precheckAndSuspend(input: PrecheckInput): Promise<Result<PrecheckOk>> {
  if (!input.ownershipResolved) {
    return refused(
      'unresolved_layout',
      'Installation records, uninstaller and path ownership are unresolved'
    )
  }
  if (!input.writersStopped) {
    return refused('not_quiescent', 'Relevant writers are not confirmed stopped')
  }
  if (
    input.suspensionSemantics?.kind !== undefined &&
    input.suspensionSemantics.kind !== 'sentinel-v1'
  ) {
    return refused('unsupported_suspension_semantics', 'Unknown suspension semantics')
  }
  const inventory = await collectInventory(input, input.fs)
  if (!inventory.ok) {
    return inventory
  }
  const now = clockOf(input)
  const token = now.randomId()
  const buildId = input.suspensionSemantics?.buildId
  if (buildId !== undefined) {
    try {
      await writeSuspensionSentinel(input.fs, input.recoveryRoot, {
        operationId: input.operationId,
        buildId,
        token,
        createdAt: now.now(),
        evidenceHash: suspensionEvidenceHash({
          ownershipResolved: true,
          writersStopped: true,
          inventoryHash: inventory.preflight.inventoryHash,
          noReplayGuarantee: false,
          buildId
        })
      })
    } catch (error) {
      const existing = await readSuspensionSentinel(input.fs, input.recoveryRoot)
      if (existing?.token !== token || input.operationId) {
        return refused('io_error', `Could not own suspension sentinel: ${String(error)}`)
      }
    }
  }
  if (input.operationId && buildId) {
    const recorded = await recordSuspension({
      ...input,
      operationId: input.operationId,
      token,
      expectedBuildId: buildId
    })
    if (!recorded.ok) {
      return recorded
    }
  }
  return {
    ok: true,
    preflight: inventory.preflight,
    suspension: createSuspensionHandle({
      ...(buildId !== undefined ? { buildId } : {}),
      token,
      recoveryRoot: input.recoveryRoot
    }),
    verification: 'pre-start-offline'
  }
}

/** Create or resume a verified recovery point; publishes only after every copy checks out. */
export async function sealForRestore(input: SealInput): Promise<Result<SealOk>> {
  return sealLatestData(input)
}

function verifiedRestore(
  input: RestoreInput,
  sealed: Seal | null,
  restoredFiles: number,
  token: string
): Result<RestoreOk> {
  const { target, recoveryRoot, verdict } = input
  return {
    ok: true,
    verdict,
    sealed,
    restoredFiles,
    suspension: createSuspensionHandle({ buildId: target.buildId, token, recoveryRoot }),
    verification: 'pre-start-offline'
  }
}

/** A cold parent may acknowledge a committed child, but may never re-enter its write loop. */
export async function verifyCommittedRestore(
  input: CommittedRestoreInput
): Promise<Result<RestoreOk>> {
  try {
    const { target, recoveryPoint, seal, token } = input
    if (
      !seal ||
      input.verdict !== 'require_confirmation' ||
      input.restartPermission !== 'declared' ||
      target.noReplayGuarantee !== true ||
      !admittedRestart(target, recoveryPoint) ||
      input.verifiedCopy !== true ||
      input.writersStopped !== true ||
      input.noPendingReplay !== true ||
      input.inventoryHash !== seal.inventoryHash ||
      input.sealInventoryHash !== seal.inventoryHash ||
      input.confirmation?.differencesHash !== seal.differenceHash ||
      verifyConfirmation(input) ||
      !(await verifyCommittedTransaction(input, seal))
    ) {
      return refused('resume_conflict', 'Committed restore does not match the approved plan')
    }
    return verifiedRestore(input, seal, 0, token)
  } catch {
    return refused('integrity_failed', 'Unreadable committed recovery evidence')
  }
}

export async function restoreWithConfirmation(input: RestoreInput): Promise<Result<RestoreOk>> {
  if (input.verdict === 'refuse') {
    return refused('unknown_compatibility', 'Compatibility verdict refuses restoration')
  }
  if (!input.target.noReplayGuarantee || !admittedRestart(input.target, input.recoveryPoint)) {
    return refused(
      'restart_permission_required',
      'Target does not guarantee no pending replay at first start'
    )
  }
  if (!input.noPendingReplay) {
    return refused(
      'pending_replay_risk',
      'No evidence that pending automation runs or messages are absent'
    )
  }
  if (!input.verifiedCopy || !input.writersStopped) {
    return refused('not_quiescent', 'Copy verification or quiescence was not re-established')
  }
  const manifest = await readManifest(input.fs, input.recoveryPoint.manifestPath)
  if (!manifest || manifest.id !== input.recoveryPoint.id) {
    return refused(
      'integrity_failed',
      'Recovery point manifest is unreadable or belongs to another point'
    )
  }
  const copyProblem = await verifyRecoveryPointCopy(input.fs, input.recoveryRoot, manifest)
  if (copyProblem) {
    return refused(
      'copy_unverifiable',
      `Recovery copy failed pre-restore verification: ${copyProblem}`
    )
  }
  const transactionPath = restoreTransactionPath(input.recoveryRoot, manifest.id)
  const existing = await readTransaction(input.fs, transactionPath)
  if (!existing && (await input.fs.lstat(transactionPath))) {
    return refused('resume_conflict', 'Unreadable restore journal')
  }
  if (
    existing &&
    existing.phase !== 'committed' &&
    input.verdict === 'require_confirmation' &&
    input.seal &&
    !verifyConfirmation(input) &&
    existing.sealId === input.seal.id &&
    existing.recoveryPointId === manifest.id &&
    existing.targetBuildId === input.target.buildId &&
    existing.inventoryHash === manifest.inventoryHash
  ) {
    try {
      await recoverInterruptedSqlite(input, manifest, existing)
    } catch (error) {
      return refused('resume_conflict', String(error))
    }
  }
  const current = await collectInventory(input, input.fs)
  if (!current.ok) {
    return current
  }
  const resuming =
    existing?.phase === 'writing' &&
    existing.completed.length > 0 &&
    existing.progressHash === current.preflight.inventoryHash &&
    existing.sealId === input.seal?.id &&
    input.seal?.inventoryHash === input.inventoryHash &&
    existing.targetBuildId === input.target.buildId &&
    input.verdict === 'require_confirmation'
  if (!resuming && current.preflight.inventoryHash !== input.inventoryHash) {
    return refused('state_changed', 'Data changed since compatibility evaluation')
  }
  if (
    !resuming &&
    input.sealInventoryHash !== undefined &&
    input.sealInventoryHash !== current.preflight.inventoryHash
  ) {
    return refused('state_changed', 'Sealed latest data changed since evaluation')
  }
  if (manifest.inventoryHash !== input.recoveryPoint.inventoryHash) {
    return refused('state_changed', 'Recovery point changed since evaluation')
  }
  if (input.restartPermission !== 'declared') {
    return refused('restart_permission_required', 'Restart permission was not admitted')
  }
  if (input.verdict === 'reuse_latest') {
    return verifiedRestore(input, null, 0, clockOf(input).randomId())
  }
  return restoreSnapshot(input, manifest, transactionPath, existing, current.preflight.inventory)
}

async function restoreSnapshot(
  input: RestoreInput,
  manifest: RecoveryManifest,
  transactionPath: string,
  existing: RestoreTransaction | null,
  inventory: readonly InventoryEntry[]
): Promise<Result<RestoreOk>> {
  const confirm = input.confirmation
  const confirmationProblem = verifyConfirmation(input)
  if (confirmationProblem) {
    return refused('confirmation_required', confirmationProblem)
  }
  const seal: Seal | undefined = input.seal
  if (!seal) {
    return refused('sealed_state_missing', 'A verified seal is required')
  }

  const sealProblem = await verifySeal(input.fs, input.recoveryRoot, seal)
  if (sealProblem) {
    return refused('sealed_state_missing', sealProblem)
  }
  const expected = transactionFor(input, manifest, seal.id)
  if (
    existing &&
    (existing.recoveryPointId !== expected.recoveryPointId ||
      existing.sealId !== expected.sealId ||
      existing.targetBuildId !== expected.targetBuildId ||
      existing.inventoryHash !== expected.inventoryHash ||
      existing.total !== expected.total)
  ) {
    return refused('resume_conflict', 'Restore transaction belongs to another operation')
  }
  let transaction = existing ?? expected
  if (transaction.phase === 'committed') {
    return refused('already_consumed', 'Restore transaction was already committed')
  }
  if (!existing) {
    await input.fs.mkdirp(join(input.recoveryRoot, 'restore-transactions'))
    await input.fs.replace(transactionPath, serialize(transaction))
  }
  const targets = restoreTargets(manifest)
  const completed = new Set(transaction.completed)
  let remaining = [...inventory]
  try {
    await prepareRestoreTargets(input, manifest, transaction)
    for (const entry of targets) {
      const key = entryKey(entry)
      if (completed.has(key)) {
        continue
      }
      remaining = remaining.filter(
        (row) =>
          entryKey(row) !== key &&
          !(
            entry.kind === 'sqlite-primary' &&
            row.root === entry.root &&
            row.rootIndex === entry.rootIndex &&
            row.sqliteGroup === entry.relativePath
          )
      )
      remaining.push(entry)
      remaining.sort((a, b) => entryKey(a).localeCompare(entryKey(b)))
      transaction = { ...transaction, progressHash: inventoryHash(remaining) }
      const problem = await writeRestoreEntry(input, manifest, entry, transaction, transactionPath)
      if (problem) {
        return refused('io_error', problem)
      }
      transaction = {
        ...transaction,
        phase: 'writing',
        completed: [...completed, key].sort()
      }
      completed.add(key)
      if (input.failAfterEntries !== undefined && completed.size >= input.failAfterEntries) {
        return refused('io_error', 'Injected interruption during restore write')
      }
    }
    await commitTransaction(input.fs, transactionPath, transaction)
  } catch (error) {
    return refused('io_error', String(error))
  }
  return verifiedRestore(input, seal, completed.size, confirm!.sealId)
}

export { clockOf, defaultClock } from './local-recovery-fs'
export type { RecoveryPoint }
