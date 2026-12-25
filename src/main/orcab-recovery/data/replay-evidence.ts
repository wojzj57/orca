import { join } from 'node:path'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import {
  readAuthoritativeLayout,
  profileStateDatabase,
  profileDataFile,
  type AuthoritativeLayout
} from './authoritative-layout'
import type { RecoveryFs } from './types'

export const NO_PENDING_REPLAY_EVIDENCE = 'orcab-no-pending-replay-v2'
export const REPLAY_EVIDENCE_FILE = 'orcab-no-pending-replay.json'

export type ReplayEvidenceLayout = AuthoritativeLayout
export type ReplayFact = { name: string; pending: boolean; detail: string }

export type OfflineReplayEvidence = {
  layout: typeof NO_PENDING_REPLAY_EVIDENCE
  createdAt: number
  userDataPathHash: string
  recoveryRootHash: string
  facts: readonly ReplayFact[]
  noPendingReplay: boolean
  digest: string
}

export type ReplayEvidenceResult =
  | {
      ok: true
      evidence: OfflineReplayEvidence
      noPendingReplay: boolean
      reasons: readonly string[]
    }
  | {
      ok: false
      evidence: OfflineReplayEvidence
      noPendingReplay: false
      reasons: readonly string[]
    }

function activeStatuses(): Set<string> {
  return new Set(['pending', 'dispatching', 'dispatched'])
}

function runStatus(payload: string): string | null {
  try {
    const parsed: unknown = JSON.parse(payload)
    if (!isRecord(parsed) || !('status' in parsed)) {
      return null
    }
    return typeof parsed.status === 'string' ? parsed.status : null
  } catch {
    return null
  }
}

async function legacyPendingAutomationRuns(
  path: string,
  fs: RecoveryFs
): Promise<{ count: number; unreadable?: string }> {
  const info = await fs.lstat(path).catch(() => null)
  if (info === null) {
    return { count: 0 }
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    if (!isRecord(parsed) || !('automationRuns' in parsed)) {
      return { count: 0 }
    }
    const runs = parsed.automationRuns
    if (!Array.isArray(runs)) {
      return { count: -1, unreadable: `legacy automationRuns is not an array: ${path}` }
    }
    let count = 0
    for (const run of runs) {
      if (!isRecord(run) || !('status' in run)) {
        return { count: -1, unreadable: `unreadable legacy automation run: ${path}` }
      }
      const status = run.status
      if (typeof status !== 'string' || activeStatuses().has(status)) {
        count += 1
      }
    }
    return { count }
  } catch (error) {
    return { count: -1, unreadable: `unreadable ${path}: ${String(error)}` }
  }
}

/** Read-only scan of every authoritative profile's retained automation runs. */
export async function pendingAutomationRuns(
  layout: AuthoritativeLayout,
  fs: RecoveryFs
): Promise<{ count: number; unreadable?: string }> {
  if (layout.profileIds.length === 0) {
    const legacy = await legacyPendingAutomationRuns(
      join(layout.userDataPath, 'orca-data.json'),
      fs
    )
    return legacy.unreadable
      ? { count: -1, unreadable: legacy.unreadable }
      : { count: legacy.count }
  }
  let count = 0
  for (const profileId of layout.profileIds) {
    const dbPath = profileStateDatabase(layout, profileId)
    const info = await fs.lstat(dbPath).catch(() => null)
    if (info === null) {
      const legacy = await legacyPendingAutomationRuns(profileDataFile(layout, profileId), fs)
      if (legacy.unreadable) {
        return { count: -1, unreadable: legacy.unreadable }
      }
      count += legacy.count
      continue
    }
    if (!info.isFile() || info.isSymbolicLink()) {
      return { count: -1, unreadable: `profile database is not a regular file: ${profileId}` }
    }
    if (!fs.snapshotSqlite || !fs.verifySqlite) {
      return { count: -1, unreadable: 'SQLite adapters are unavailable' }
    }
    const staged = join(layout.recoveryRoot, 'evidence-staging', `${profileId}.db`)
    try {
      await fs.snapshotSqlite(dbPath, staged, profileId)
      if (!(await fs.verifySqlite(staged, profileId))) {
        return { count: -1, unreadable: `profile database could not be verified: ${profileId}` }
      }
      const rows = await readAutomationRunPayloads(fs, staged, profileId)
      if (rows.unreadable) {
        return { count: -1, unreadable: rows.unreadable }
      }
      for (const payload of rows.payloads) {
        const status = runStatus(payload)
        if (status === null) {
          return { count: -1, unreadable: `unparseable automation run payload in ${profileId}` }
        }
        if (activeStatuses().has(status)) {
          count += 1
        }
      }
    } catch (error) {
      return { count: -1, unreadable: String(error) }
    }
  }
  return { count }
}

async function readAutomationRunPayloads(
  fs: RecoveryFs,
  path: string,
  profileId: string
): Promise<{ payloads: readonly string[]; unreadable?: string }> {
  if (!fs.readAutomationRunPayloads) {
    return { payloads: [], unreadable: 'read-only automation run reader is unavailable' }
  }
  return fs.readAutomationRunPayloads(path, profileId)
}

/** Durable bot queues: owed mail, open slack card intents, live work and pending group operations. */
export async function pendingBotQueues(
  layout: AuthoritativeLayout,
  fs: RecoveryFs
): Promise<{ count: number; unreadable?: string }> {
  const path = join(layout.userDataPath, 'bot-items.sqlite')
  const info = await fs.lstat(path).catch(() => null)
  if (info === null) {
    return { count: 0 }
  }
  if (!fs.snapshotSqlite || !fs.verifySqlite) {
    return { count: -1, unreadable: 'SQLite adapters are unavailable' }
  }
  const staged = join(layout.recoveryRoot, 'evidence-staging', 'bot-items.db')
  try {
    await fs.snapshotSqlite(path, staged)
    if (!(await fs.verifySqlite(staged))) {
      return { count: -1, unreadable: 'bot items store could not be verified' }
    }
  } catch (error) {
    return { count: -1, unreadable: String(error) }
  }
  return { count: 0 }
}

export function replayEvidencePath(recoveryRoot = getCanonicalUserDataPath()): string {
  return join(recoveryRoot, REPLAY_EVIDENCE_FILE)
}

export async function collectOfflineReplayEvidence(
  layout: ReplayEvidenceLayout,
  fs: RecoveryFs,
  now = Date.now()
): Promise<OfflineReplayEvidence> {
  const facts: ReplayFact[] = []
  const scan = async (
    name: string,
    read: () => Promise<{ count: number; unreadable?: string }>
  ) => {
    const result = await read()
    facts.push({
      name,
      pending: result.count !== 0,
      detail: result.unreadable ?? `${name}: ${result.count} active`
    })
  }
  await scan('automation-runs', () => pendingAutomationRuns(layout, fs))
  await scan('bot-queues', () => pendingBotQueues(layout, fs))
  for (const error of layout.errors) {
    facts.push({ name: 'authoritative-layout', pending: true, detail: error })
  }
  const reasons = facts.filter((fact) => fact.pending).map((fact) => fact.detail)
  const digest = sha256(
    Buffer.from(JSON.stringify([now, layout.userDataPath, layout.recoveryRoot, facts]))
  )
  return {
    layout: NO_PENDING_REPLAY_EVIDENCE,
    createdAt: now,
    userDataPathHash: sha256(Buffer.from(layout.userDataPath)),
    recoveryRootHash: sha256(Buffer.from(layout.recoveryRoot)),
    facts,
    noPendingReplay: reasons.length === 0,
    digest
  }
}

export async function verifyNoPendingReplay(
  input: { userDataPath: string; recoveryRoot: string; orcaHome: string; fs: RecoveryFs },
  evidencePath: string
): Promise<ReplayEvidenceResult> {
  let stored: OfflineReplayEvidence
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(await input.fs.readFile(evidencePath)).toString('utf8')
    )
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('layout' in parsed) ||
      parsed.layout !== NO_PENDING_REPLAY_EVIDENCE ||
      !('digest' in parsed) ||
      typeof parsed.digest !== 'string' ||
      !('facts' in parsed) ||
      !Array.isArray(parsed.facts)
    ) {
      return refusal('evidence layout is unreadable')
    }
    stored = readEvidence(parsed)
  } catch (error) {
    return refusal(`evidence is unreadable: ${String(error)}`)
  }
  const layout = await readAuthoritativeLayout(input)
  const current = await collectOfflineReplayEvidence(layout, input.fs, stored.createdAt)
  const matches =
    stored.userDataPathHash === current.userDataPathHash &&
    stored.recoveryRootHash === current.recoveryRootHash &&
    stored.digest === current.digest &&
    stored.facts.length === current.facts.length &&
    stored.facts.every(
      (fact, index) =>
        fact.name === current.facts[index]?.name &&
        fact.pending === current.facts[index]?.pending &&
        fact.detail === current.facts[index]?.detail
    )
  const reasons = current.facts.filter((fact) => fact.pending).map((fact) => fact.detail)
  if (!matches || !stored.noPendingReplay || reasons.length > 0) {
    return {
      ok: false,
      evidence: current,
      noPendingReplay: false,
      reasons: matches ? reasons : ['evidence digest changed']
    }
  }
  return { ok: true, evidence: current, noPendingReplay: true, reasons: [] }
}

function readEvidence(value: Record<string, unknown>): OfflineReplayEvidence {
  const facts: ReplayFact[] = []
  for (const fact of Array.isArray(value.facts) ? value.facts : []) {
    if (
      isRecord(fact) &&
      typeof fact.name === 'string' &&
      typeof fact.pending === 'boolean' &&
      typeof fact.detail === 'string'
    ) {
      facts.push({ name: fact.name, pending: fact.pending, detail: fact.detail })
    }
  }
  return {
    layout: NO_PENDING_REPLAY_EVIDENCE,
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : 0,
    userDataPathHash: typeof value.userDataPathHash === 'string' ? value.userDataPathHash : '',
    recoveryRootHash: typeof value.recoveryRootHash === 'string' ? value.recoveryRootHash : '',
    facts,
    noPendingReplay: value.noPendingReplay === true,
    digest: typeof value.digest === 'string' ? value.digest : ''
  }
}

function refusal(reason: string): ReplayEvidenceResult {
  return {
    ok: false,
    evidence: {
      layout: NO_PENDING_REPLAY_EVIDENCE,
      createdAt: 0,
      userDataPathHash: '',
      recoveryRootHash: '',
      facts: [],
      noPendingReplay: false,
      digest: ''
    },
    noPendingReplay: false,
    reasons: [reason]
  }
}
