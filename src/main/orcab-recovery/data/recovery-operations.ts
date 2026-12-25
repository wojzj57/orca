import { join } from 'node:path'
import { verifyConfirmation } from './compatibility'
import {
  restoreTransactionPath,
  restoreTargets,
  transactionFor,
  readTransaction,
  writeRestoreEntry,
  commitTransaction
} from './restore-transaction'
import { collectInventory, refused } from './inventory'
import { entryKey, readManifest, serialize, verifyRecoveryPointCopy } from './recovery-manifest'
import { sealLatestData, verifySeal } from './sealing'
import {
  createSuspensionHandle,
  suspensionEvidenceHash,
  writeSuspensionSentinel,
  readSuspensionSentinel
} from './suspension'
import type {
  PrecheckInput,
  PrecheckOk,
  RecoveryClock,
  RecoveryPoint,
  RestoreInput,
  RestoreOk,
  Result,
  Seal,
  SealInput,
  SealOk
} from './types'

export function defaultClock(): RecoveryClock {
  return {
    now: () => Date.now(),
    randomId: () => `${Date.now()}-${Math.random().toString(16).slice(2)}`
  }
}

export function clockOf(input: { clock?: RecoveryClock }): RecoveryClock {
  return input.clock ?? defaultClock()
}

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
      if (existing?.token !== token) {
        return refused('io_error', `Could not own suspension sentinel: ${String(error)}`)
      }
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

export async function restoreWithConfirmation(input: RestoreInput): Promise<Result<RestoreOk>> {
  if (input.verdict === 'refuse') {
    return refused('unknown_compatibility', 'Compatibility verdict refuses restoration')
  }
  if (
    !input.target.noReplayGuarantee ||
    input.target.suspensionSemantics?.buildId !== input.target.buildId
  ) {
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
  const current = await collectInventory(input, input.fs)
  if (!current.ok) {
    return current
  }
  if (current.preflight.inventoryHash !== input.inventoryHash) {
    return refused('state_changed', 'Data changed since compatibility evaluation')
  }
  if (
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
    return {
      ok: true,
      verdict: 'reuse_latest',
      sealed: null,
      restoredFiles: 0,
      suspension: createSuspensionHandle({
        buildId: input.target.buildId,
        token: clockOf(input).randomId(),
        recoveryRoot: input.recoveryRoot
      }),
      verification: 'pre-start-offline'
    }
  }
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
  const transactionPath = restoreTransactionPath(input.recoveryRoot, manifest.id)
  const expected = transactionFor(input, manifest, seal.id)
  const existing = await readTransaction(input.fs, transactionPath)
  if (
    existing &&
    (existing.recoveryPointId !== expected.recoveryPointId ||
      existing.sealId !== expected.sealId ||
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
  try {
    for (const entry of targets) {
      const key = entryKey(entry)
      if (completed.has(key)) {
        continue
      }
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
  return {
    ok: true,
    verdict: input.verdict,
    sealed: seal,
    restoredFiles: completed.size,
    suspension: createSuspensionHandle({
      buildId: input.target.buildId,
      token: confirm!.sealId,
      recoveryRoot: input.recoveryRoot
    }),
    verification: 'pre-start-offline'
  }
}

export type { RecoveryPoint }
