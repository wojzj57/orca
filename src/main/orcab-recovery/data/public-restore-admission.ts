import { join } from 'node:path'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import { readAuthoritativeLayout, type AuthoritativeLayout } from './authoritative-layout'
import { pendingAutomationRuns, pendingBotQueues } from './replay-evidence'
import type { RecoveryFs } from './types'

export const PUBLIC_BUILD_VERSION = '1.4.319'
export const UNMODIFIED_PUBLIC_BUILD_ID = 'official-public-1.4.319'

export type PublicBuildFiles = {
  /** The unmodified public install's resources root (package.json + .build-hash). */
  installRoot: string
  /** Snapshot data root whose durable state is being evaluated. */
  userDataPath: string
  recoveryRoot: string
  orcaHome: string
}

export type InstallerQuiescence = {
  ownershipResolved: boolean
  uninstallerResolved: boolean
  pathsOwned: boolean
  writersStopped: boolean
  earlyLaunchBlocked: boolean
}

export type ReplaySourceFindings = {
  pendingAutomationRuns: boolean
  owedBotMail: boolean
  overdueScheduledAutomations: boolean
  rebootedTurns: boolean
  connectorOutbox: boolean
  backgroundQueues: boolean
  unreadable: readonly string[]
}

export type PublicRestoreFacts = {
  version: string
  unmodifiedPublicBuild: boolean
  offlineStateSupported: boolean
  snapshotVerified: boolean
  snapshotCompatible: boolean
  replaySourcesClear: boolean
  installerQuiescence: boolean
  findings: ReplaySourceFindings
}

export type PublicRestoreDecision = {
  verdict: 'admit' | 'refuse'
  reason: string
  facts: PublicRestoreFacts
  /** Concrete steps to reach a recoverable state after a refusal. */
  recovery: readonly string[]
}

export type PublicRestoreInput = PublicBuildFiles & {
  fs: RecoveryFs
  installer: InstallerQuiescence
  verifiedCopy: boolean
  snapshotCompatible: boolean
  /** Unix ms at which the target would first start. */
  now: number
}

async function readJson(fs: RecoveryFs, path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

async function readVersion(
  input: PublicRestoreInput
): Promise<{ version: string; unmodified: boolean }> {
  const parsed = await readJson(input.fs, join(input.installRoot, 'package.json'))
  if (parsed === null || typeof parsed.version !== 'string') {
    return { version: '', unmodified: false }
  }
  const hashPath = join(input.installRoot, '.build-hash')
  let hash = ''
  try {
    hash = Buffer.from(await input.fs.readFile(hashPath))
      .toString('utf8')
      .trim()
  } catch {
    hash = ''
  }
  return {
    version: parsed.version,
    unmodified: parsed.version === PUBLIC_BUILD_VERSION && /^[0-9a-f]{16}$/.test(hash)
  }
}

async function jsonArray(
  fs: RecoveryFs,
  path: string,
  key: string
): Promise<{ values: unknown[] | null; unreadable: string | null }> {
  const info = await fs.lstat(path).catch(() => null)
  if (info === null) {
    return { values: [], unreadable: null }
  }
  const parsed = await readJson(fs, path)
  if (parsed === null) {
    return { values: null, unreadable: `unreadable ${path}` }
  }
  if (!(key in parsed)) {
    return { values: [], unreadable: null }
  }
  if (!Array.isArray(parsed[key])) {
    return { values: null, unreadable: `${key} in ${path} is not an array` }
  }
  return { values: parsed[key], unreadable: null }
}

/** Overdue enabled schedules across every authoritative profile, not a sample id. */
export async function overdueSchedules(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  now: number
): Promise<{ overdue: boolean; unreadable: readonly string[] }> {
  const errors: string[] = []
  const sources = [
    join(layout.userDataPath, 'orca-data.json'),
    ...layout.profileIds.map((id) => join(layout.userDataPath, 'profiles', id, 'orca-data.json'))
  ]
  for (const path of sources) {
    const result = await jsonArray(fs, path, 'automations')
    if (result.unreadable) {
      errors.push(result.unreadable)
      continue
    }
    for (const automation of result.values ?? []) {
      if (!isRecord(automation)) {
        return { overdue: true, unreadable: [...errors, 'unreadable automation definition'] }
      }
      if (automation.enabled !== true) {
        continue
      }
      const next = automation.nextRunAt
      if (typeof next !== 'number' || !Number.isSafeInteger(next)) {
        return { overdue: true, unreadable: [...errors, 'unreadable nextRunAt'] }
      }
      if (next <= now) {
        return { overdue: true, unreadable: errors }
      }
    }
  }
  return { overdue: false, unreadable: errors }
}

export async function scanReplaySources(input: {
  layout: AuthoritativeLayout
  fs: RecoveryFs
  now: number
}): Promise<ReplaySourceFindings> {
  const { layout, fs, now } = input
  const errors: string[] = []
  const runs = await pendingAutomationRuns(layout, fs)
  if (runs.unreadable) {
    errors.push(runs.unreadable)
  }
  const queues = await pendingBotQueues(layout, fs)
  if (queues.unreadable) {
    errors.push(queues.unreadable)
  }
  const overdue = await overdueSchedules(layout, fs, now)
  errors.push(...overdue.unreadable)
  const fileHasContent = async (path: string): Promise<boolean> => {
    const info = await fs.lstat(path).catch(() => null)
    if (info === null) {
      return false
    }
    const parsed = await readJson(fs, path)
    if (parsed === null) {
      errors.push(`unreadable outbox ${path}`)
      return true
    }
    return Object.keys(parsed).length > 0
  }
  const connectorOutbox =
    (await fileHasContent(join(layout.userDataPath, 'connector-turn-outbox.json'))) ||
    (await fileHasContent(join(layout.userDataPath, 'bot-share-phone-credential-outbox.json')))
  const rebooted = join(layout.userDataPath, 'agent-hooks', 'last-status.db')
  const rebootedInfo = await fs.lstat(rebooted).catch(() => null)
  const walInfo = await fs.lstat(`${rebooted}-wal`).catch(() => null)
  const queued = join(layout.orcaHome, 'agent-session-attachments')
  const queuedInfo = await fs.lstat(queued).catch(() => null)
  return {
    pendingAutomationRuns: runs.count !== 0,
    owedBotMail: queues.count !== 0,
    overdueScheduledAutomations: overdue.overdue,
    rebootedTurns: rebootedInfo !== null || walInfo !== null,
    connectorOutbox,
    backgroundQueues: queuedInfo !== null,
    unreadable: errors
  }
}

/** An unmodified public build needs legacy JSON state; no profile-state DB or profile index. */
export async function offlineStateSupported(
  layout: AuthoritativeLayout,
  fs: RecoveryFs
): Promise<boolean> {
  const legacy = await fs.lstat(join(layout.userDataPath, 'orca-data.json'))
  const index = await fs.lstat(join(layout.userDataPath, 'orca-profile-index.json'))
  for (const id of layout.profileIds) {
    if (await fs.lstat(join(layout.userDataPath, 'profiles', id, 'profile-state.db'))) {
      return false
    }
  }
  return legacy !== null && index === null
}

export async function evaluatePublicRestore(
  input: PublicRestoreInput
): Promise<PublicRestoreDecision> {
  const version = await readVersion(input)
  const layout = await readAuthoritativeLayout(input)
  const findings = await scanReplaySources({ layout, fs: input.fs, now: input.now })
  const replaySourcesClear =
    !findings.pendingAutomationRuns &&
    !findings.owedBotMail &&
    !findings.overdueScheduledAutomations &&
    !findings.rebootedTurns &&
    !findings.connectorOutbox &&
    !findings.backgroundQueues &&
    findings.unreadable.length === 0
  const quiescence =
    input.installer.ownershipResolved &&
    input.installer.uninstallerResolved &&
    input.installer.pathsOwned &&
    input.installer.writersStopped &&
    input.installer.earlyLaunchBlocked
  const facts: PublicRestoreFacts = {
    version: version.version,
    unmodifiedPublicBuild: version.unmodified,
    offlineStateSupported: await offlineStateSupported(layout, input.fs),
    snapshotVerified: input.verifiedCopy,
    snapshotCompatible: input.snapshotCompatible,
    replaySourcesClear,
    installerQuiescence: quiescence,
    findings
  }
  const refuse = (reason: string, recovery: readonly string[]): PublicRestoreDecision => ({
    verdict: 'refuse',
    reason,
    facts,
    recovery
  })
  if (!version.unmodified || layout.errors.length > 0) {
    return refuse('target is not the unmodified official public build', [
      'Verify package.json version and .build-hash against the official 1.4.319 release',
      'Resolve the authoritative profile index before replacement'
    ])
  }
  if (!facts.offlineStateSupported) {
    return refuse('snapshot uses offline state the public build cannot read', [
      'Restore the matching legacy orca-data.json snapshot without a profile-state database or profile index'
    ])
  }
  if (!facts.snapshotVerified || !facts.snapshotCompatible) {
    return refuse('recovery copy was not verified or is incompatible', [
      'Run createAndVerifyRecoveryPoint and evaluateCompatibility before replacement'
    ])
  }
  if (!replaySourcesClear) {
    return refuse(`replay sources remain: ${describeFindings(findings)}`, [
      'Settle or remove pending and overdue automation runs in a supported build first',
      'Drain owed bot mail, connector turn outbox and background queues while writers are stopped',
      'Remove or spend rebooted-turn state, then regenerate offline evidence'
    ])
  }
  if (!quiescence) {
    return refuse('installer quiescence evidence is incomplete', [
      'Resolve installation records, uninstaller and path ownership',
      'Stop all relevant writers and block early launch before any destructive action'
    ])
  }
  return { verdict: 'admit', reason: 'offline public restore', facts, recovery: [] }
}

function describeFindings(findings: ReplaySourceFindings): string {
  const names: string[] = []
  if (findings.pendingAutomationRuns) {
    names.push('pending automation runs')
  }
  if (findings.owedBotMail) {
    names.push('owed bot mail')
  }
  if (findings.overdueScheduledAutomations) {
    names.push('overdue scheduled automations')
  }
  if (findings.rebootedTurns) {
    names.push('rebooted turns')
  }
  if (findings.connectorOutbox) {
    names.push('connector outbox')
  }
  if (findings.backgroundQueues) {
    names.push('background queues')
  }
  if (findings.unreadable.length > 0) {
    names.push(`unreadable: ${findings.unreadable.join('; ')}`)
  }
  return names.join(', ')
}

export function publicRestoreEvidenceHash(facts: PublicRestoreFacts): string {
  return sha256(Buffer.from(JSON.stringify(facts)))
}
