import { join, win32 } from 'node:path'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import { AUTOMATION_RUN_STATUSES } from '../../../shared/bots/work/bot-activity-schema'
import { classify, databaseStore, sqliteGroup } from './inventory-classification'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import {
  readAuthoritativeLayout,
  PROFILE_STATE_DATABASE,
  type AuthoritativeLayout
} from './authoritative-layout'
import {
  automationProfiles,
  checkDirectory,
  profileDirectory,
  withReplayCopy
} from './public-profile-replay'
import { pendingStarts, type PendingStart } from './automation-start-replay'
export { withReplayCopy } from './public-profile-replay'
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

type Pending = { count: number; unreadable?: string; retryState?: PendingStart }

function countActiveRuns(runs: unknown): number {
  if (!Array.isArray(runs)) {
    throw new Error('Invalid automation history')
  }
  let count = 0
  for (const run of runs) {
    const status = isRecord(run) && AUTOMATION_RUN_STATUSES.find((value) => value === run.status)
    if (!status) {
      throw new Error('Unknown automation status')
    }
    if (!isFinalAutomationRunStatus(status)) {
      count++
    }
  }
  return count
}

export async function pendingAutomationRuns(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  now = Date.now()
): Promise<Pending> {
  try {
    let count = 0
    let retryState: PendingStart | undefined
    for await (const { state, history, retries } of automationProfiles(layout, fs, 'history')) {
      if (history && 'automationRuns' in state) {
        count += countActiveRuns(state.automationRuns)
      }
      if (retries) {
        const pending = pendingStarts(state, now)
        count += pending.length
        if (pending.length) {
          retryState = retryState === 'retry' || pending.includes('retry') ? 'retry' : 'waiting'
        }
      }
    }
    return retryState ? { count, retryState } : { count }
  } catch {
    return { count: -1, unreadable: 'Unable to verify automation history' }
  }
}

/** Both the shared userData root and individual profile directories can retain queues. */
export async function pendingBotQueues(
  layout: AuthoritativeLayout,
  fs: RecoveryFs
): Promise<Pending> {
  try {
    await checkDirectory(layout.userDataPath, fs)
    let count = 0
    for (const id of [undefined, ...layout.profileIds]) {
      const directory = id ? await profileDirectory(layout, fs, id) : layout.userDataPath
      for (const prefix of ['', 'agent-hooks', 'imessage']) {
        const root = join(directory, prefix)
        await checkDirectory(root, fs)
        const files = await fs.readdir(root)
        for (const file of files) {
          const relative = prefix ? `${prefix}/${file}` : file
          const entry = classify(relative)
          if (entry.exclude || !entry.kind.startsWith('sqlite-')) {
            continue
          }
          const store = databaseStore(sqliteGroup(relative))
          if (
            !store ||
            !files.includes(sqliteGroup(file)) ||
            (store === PROFILE_STATE_DATABASE && !id)
          ) {
            throw new Error('Unknown or incomplete database')
          }
          if (entry.kind === 'sqlite-primary' && store !== PROFILE_STATE_DATABASE) {
            const { readPendingBusinessRows } = await import('./business-sqlite.js')
            count += await withReplayCopy(layout, fs, join(directory, store), store, id, (path) =>
              readPendingBusinessRows(path, store)
            )
          }
        }
      }
    }
    return { count }
  } catch {
    return { count: -1, unreadable: 'Unable to verify business database queues' }
  }
}

export function replayEvidencePath(recoveryRoot = getCanonicalUserDataPath()): string {
  return join(recoveryRoot, REPLAY_EVIDENCE_FILE)
}

export async function collectOfflineReplayEvidence(
  layout: ReplayEvidenceLayout,
  fs: RecoveryFs,
  createdAt = Date.now()
): Promise<OfflineReplayEvidence> {
  const facts: ReplayFact[] = []
  const scan = async (name: string, read: () => Promise<Pending>) => {
    const result = await read()
    facts.push({
      name,
      pending: result.count !== 0,
      detail:
        result.unreadable ??
        (result.retryState
          ? `${name}: ${result.count} pending, one-time start retry ${result.retryState === 'waiting' ? 'waiting' : 'due'}`
          : `${name}: ${result.count} active`)
    })
  }
  // A resumed issuance reuses createdAt for its digest only. Backoff is evaluated at this read.
  await scan('automation-runs', () => pendingAutomationRuns(layout, fs, Date.now()))
  await scan('bot-queues', () => pendingBotQueues(layout, fs))
  for (const error of layout.errors) {
    facts.push({ name: 'authoritative-layout', pending: true, detail: error })
  }
  const reasons = facts.filter((fact) => fact.pending).map((fact) => fact.detail)
  // Electron and the recovery tool can spell the same Windows profile as orca or Orca.
  const identity = (path: string) =>
    process.platform === 'win32' ? win32.normalize(path).toLowerCase() : path
  const userData = identity(layout.userDataPath)
  const root = identity(layout.recoveryRoot)
  const digest = sha256(
    Buffer.from(JSON.stringify([createdAt, userData, root, identity(layout.orcaHome), facts]))
  )
  return {
    layout: NO_PENDING_REPLAY_EVIDENCE,
    createdAt,
    userDataPathHash: sha256(Buffer.from(userData)),
    recoveryRootHash: sha256(Buffer.from(root)),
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
  } catch {
    return refusal('evidence is unreadable')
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
      reasons: matches ? reasons : ['evidence digest changed', ...reasons]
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
