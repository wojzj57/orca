import { startupAlreadyAccepted } from './first-start'
import { join } from 'node:path'
import { createRecoveryAdapter } from './sqlite-adapter'
import {
  collectOfflineReplayEvidence,
  replayEvidencePath,
  verifyNoPendingReplay
} from './replay-evidence'
import { readAuthoritativeLayout } from './authoritative-layout'
import { suspensionSentinelPath } from './suspension'
import { SENTINEL_PROTOCOL_V1 } from './startup-suspension'
import { isRecord } from './json-record'
import type { Result } from './types'

export const RELEASE_LAYOUT = 'orcab-release-v1'
import {
  bound,
  writesMayBeUnfinished,
  issuanceMatches,
  checkCompletedCheckpoint,
  matchesJournal,
  digest,
  encode,
  ensureArtifact,
  operationPath,
  read,
  refuse,
  releasePath,
  valid,
  type Input,
  type Paths
} from './release-checkpoint'
export {
  markRecoveryWrite,
  recordSuspension,
  verifyRecoveryWrite,
  OPERATION_FILE
} from './release-checkpoint'
export type ReleaseIssuanceInput = Input & {
  businessChecksPassed: boolean
  now?: number
  finalCheck?: () => Promise<boolean>
}
export type ReleaseArtifacts = {
  evidencePath: string
  releasePath: string
  token: string
  evidenceDigest: string
}
export type ReleaseIssuance = Result<ReleaseArtifacts>
type Verification = Paths & { expectedBuildId: string }
type Disposition = {
  ok: boolean
  disposition: 'none' | 'completed' | 'cancelled' | 'blocked'
  reason?: string
}

export async function verifyCompletedReceipt(input: Input & { intentDigest: string }) {
  const receipt = await checkCompletedCheckpoint(input)
  if (!receipt.ok) {
    return receipt
  }
  return verifyIssuedRelease(input)
}
async function settle(
  input: ReleaseIssuanceInput,
  phase: 'completed' | 'cancelled'
): Promise<ReleaseIssuance> {
  const fs = input.fs ?? createRecoveryAdapter().fs
  const { recoveryRoot, operationId, token, expectedBuildId } = input
  const record = await bound(fs, input)
  if (
    !record ||
    !(record.phase === 'pending' || (phase === 'completed' && record.phase === 'writing')) ||
    input.businessChecksPassed !== true
  ) {
    return refuse('The recovery operation is not eligible for release')
  }
  const journal = await read(fs, join(recoveryRoot, 'recovery-state.json'))
  if (journal && journal.operationId !== operationId) {
    return refuse('Operation journal mismatch')
  }
  if (
    phase === 'cancelled' &&
    journal &&
    journal.operationId === operationId &&
    writesMayBeUnfinished(journal)
  ) {
    return refuse('Writes may be unfinished')
  }
  const layout = await readAuthoritativeLayout({ ...input, fs })
  if (layout.errors.length) {
    return refuse(layout.errors.join(', '))
  }
  const prior = record.issuance
  if (
    prior !== undefined &&
    (!isRecord(prior) || typeof prior.at !== 'number' || !Number.isSafeInteger(prior.at))
  ) {
    return refuse('Malformed issuance checkpoint')
  }
  const at = isRecord(prior) && typeof prior.at === 'number' ? prior.at : (input.now ?? Date.now())
  const currentIntent = record.intentDigest
  if (
    currentIntent &&
    journal &&
    (!isRecord(journal.intent) ||
      digest(journal.intent) !== currentIntent ||
      journal.step !== 'restartcheck' ||
      journal.result !== 'in-progress' ||
      !isRecord(journal.attempts) ||
      journal.attempts.switch !== 1)
  ) {
    return refuse('The release checkpoint changed')
  }
  const evidence = await collectOfflineReplayEvidence(layout, fs, at)
  if (!evidence.noPendingReplay) {
    return { ok: false, reason: 'pending_replay_risk', detail: 'Pending replay sources' }
  }
  const evidencePath = replayEvidencePath(recoveryRoot)
  const path = releasePath(recoveryRoot)
  const terminalRequired = phase === 'completed' && !!currentIntent && !!journal
  const release = {
    terminalRequired,
    layout: RELEASE_LAYOUT,
    operationId,
    token,
    explicit: true,
    phase,
    declaredProtocol: SENTINEL_PROTOCOL_V1,
    declaredBuildId: phase === 'completed' ? expectedBuildId : record.sourceBuildId,
    evidenceDigest: evidence.digest,
    issuedAt: at,
    intentDigest: currentIntent
  }
  const boundEvidence = {
    ...evidence,
    operationId,
    token,
    expectedBuildId,
    intentDigest: currentIntent,
    phase
  }
  const issuance = {
    terminalRequired,
    at,
    phase,
    operationId,
    token,
    expectedBuildId,
    intentDigest: currentIntent,
    releaseDigest: digest(release),
    evidenceDigest: digest(boundEvidence)
  }
  const persistIssuance = async (): Promise<ReleaseIssuance> => {
    if (prior === undefined) {
      if ((await fs.lstat(evidencePath)) || (await fs.lstat(path))) {
        return refuse('Unowned release residue')
      }
      await fs.replace(operationPath(recoveryRoot), encode({ ...record, issuance }))
    } else if (digest(prior) !== digest(issuance)) {
      return refuse('Recovery issuance data changed')
    }
    const existingEvidence = await read(fs, evidencePath)
    const existingRelease = await read(fs, path)
    if (
      (existingRelease &&
        (!existingEvidence || digest(existingRelease) !== issuance.releaseDigest)) ||
      (existingEvidence && digest(existingEvidence) !== issuance.evidenceDigest)
    ) {
      return refuse('Unrecognized or damaged issuance artifacts')
    }
    if (
      !(await ensureArtifact(fs, evidencePath, boundEvidence)) ||
      (currentIntent && (await input.finalCheck?.()) !== true) ||
      !(await ensureArtifact(fs, path, release))
    ) {
      return refuse('Conflicting release artifacts')
    }
    const pending = await bound(fs, input)
    if (
      !pending ||
      pending.phase !== record.phase ||
      !pending.issuance ||
      digest(pending.issuance) !== digest(issuance) ||
      digest(await read(fs, evidencePath)) !== issuance.evidenceDigest ||
      digest(await read(fs, path)) !== issuance.releaseDigest ||
      !(await verifyNoPendingReplay({ ...input, fs }, evidencePath)).ok ||
      (currentIntent && (await input.finalCheck?.()) !== true)
    ) {
      return refuse('Recovery state changed during issuance')
    }
    await fs.replace(
      operationPath(recoveryRoot),
      encode({
        ...pending,
        phase,
        releaseDigest: issuance.releaseDigest,
        evidenceDigest: issuance.evidenceDigest
      })
    )
    return { ok: true, evidencePath, releasePath: path, token, evidenceDigest: evidence.digest }
  }
  return persistIssuance()
}

export function issueVerifiedRelease(input: ReleaseIssuanceInput): Promise<ReleaseIssuance> {
  return settle(input, 'completed')
}
export function cancelVerifiedSuspension(input: Input): Promise<ReleaseIssuance> {
  return settle({ ...input, businessChecksPassed: true }, 'cancelled')
}

export async function verifyIssuedRelease(
  input: Verification
): Promise<Result<{ digest: string }>> {
  const { recoveryRoot, expectedBuildId } = input
  const fs = input.fs ?? createRecoveryAdapter().fs
  try {
    const record = await read(fs, operationPath(recoveryRoot))
    const release = await read(fs, releasePath(recoveryRoot))
    const evidence = await read(fs, replayEvidencePath(recoveryRoot))
    if (
      !valid(expectedBuildId) ||
      !record ||
      !release ||
      !evidence ||
      release.layout !== RELEASE_LAYOUT ||
      typeof record.operationId !== 'string' ||
      typeof record.token !== 'string' ||
      typeof record.expectedBuildId !== 'string' ||
      !(await bound(fs, {
        ...input,
        operationId: record.operationId,
        token: record.token,
        expectedBuildId: record.expectedBuildId
      })) ||
      (record.phase !== 'completed' && record.phase !== 'cancelled') ||
      record.phase !== release.phase ||
      (record.phase === 'completed' ? record.expectedBuildId : record.sourceBuildId) !==
        expectedBuildId ||
      release.declaredBuildId !== expectedBuildId ||
      release.declaredProtocol !== SENTINEL_PROTOCOL_V1 ||
      release.operationId !== record.operationId ||
      release.token !== record.token ||
      release.explicit !== true ||
      release.evidenceDigest !== evidence.digest ||
      evidence.operationId !== record.operationId ||
      evidence.token !== record.token ||
      evidence.phase !== record.phase ||
      evidence.expectedBuildId !== record.expectedBuildId ||
      evidence.intentDigest !== record.intentDigest ||
      release.intentDigest !== record.intentDigest ||
      !issuanceMatches(record, release, evidence)
    ) {
      return refuse('Release binding changed')
    }
    if (
      record.phase === 'completed' &&
      record.terminalDigest &&
      typeof evidence.digest === 'string' &&
      (await startupAlreadyAccepted(fs, recoveryRoot, record))
    ) {
      return { ok: true, digest: evidence.digest }
    }
    const current = await verifyNoPendingReplay({ ...input, fs }, replayEvidencePath(recoveryRoot))
    if (!current.ok) {
      return refuse('Replay evidence changed')
    }
    return { ok: true, digest: current.evidence.digest }
  } catch (error) {
    return refuse(String(error))
  }
}

export async function verifyStartupDisposition(input: Verification): Promise<Disposition> {
  const fs = input.fs ?? createRecoveryAdapter().fs
  const root = input.recoveryRoot
  const blocked = (reason: string): Disposition => ({ ok: false, disposition: 'blocked', reason })
  try {
    const journal = await read(fs, join(root, 'recovery-state.json'))
    if (
      journal &&
      !(journal.step === 'done' && (journal.result === 'succeeded' || journal.result === 'refused'))
    ) {
      return blocked('Unsettled recovery journal')
    }
    for (const name of [
      'orcab-history-transfer.json',
      'registration-guard.json',
      'switch-guard.json',
      'switch-guard.json.child'
    ]) {
      if ((await fs.lstat(join(root, name))) || (await fs.lstat(join(root, `${name}.claimed`)))) {
        return blocked('Unfinished authorization')
      }
    }
    const record = await read(fs, operationPath(root))
    if (!record) {
      for (const file of [
        suspensionSentinelPath(root),
        releasePath(root),
        replayEvidencePath(root)
      ]) {
        if (await fs.lstat(file)) {
          return blocked('Orphaned recovery control')
        }
      }
      return journal ? blocked('Missing recovery record') : { ok: true, disposition: 'none' }
    }
    if (record.phase !== 'completed' && record.phase !== 'cancelled') {
      return blocked('Operation is unfinished')
    }
    if (!matchesJournal(record, journal)) {
      return blocked('Journal conflicts with release')
    }
    const result = await verifyIssuedRelease(input)
    if (!result.ok) {
      return blocked(result.detail)
    }
    return { ok: true, disposition: record.phase }
  } catch (error) {
    return blocked(String(error))
  }
}
