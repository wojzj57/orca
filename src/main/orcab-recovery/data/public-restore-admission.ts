import { join } from 'node:path'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import { readAuthoritativeLayout, type AuthoritativeLayout } from './authoritative-layout'
import { pendingAutomationRuns, pendingBotQueues } from './replay-evidence'
import type { RecoveryFs } from './types'
import { hasDueSchedules } from './public-profile-replay'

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
  retryState?: 'waiting' | 'retry'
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
  verifiedBaseline?: { version: string; sha256: string; verified: boolean; kind: string }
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
  const baseline = input.verifiedBaseline
  if (baseline) {
    return {
      version: baseline.version,
      unmodified:
        baseline.verified === true &&
        baseline.kind === 'officialBaseline' &&
        /^\d+\.\d+\.\d+$/.test(baseline.version) &&
        /^[a-f0-9]{64}$/.test(baseline.sha256)
    }
  }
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

export async function overdueSchedules(
  layout: AuthoritativeLayout,
  fs: RecoveryFs,
  now: number
): Promise<{ overdue: boolean; unreadable: readonly string[] }> {
  try {
    return { overdue: await hasDueSchedules(layout, fs, now), unreadable: [] }
  } catch {
    return { overdue: true, unreadable: ['Unable to verify profile schedules'] }
  }
}

export async function scanReplaySources(input: {
  layout: AuthoritativeLayout
  fs: RecoveryFs
  now: number
}): Promise<ReplaySourceFindings> {
  const { layout, fs, now } = input
  const errors: string[] = []
  const runs = await pendingAutomationRuns(layout, fs, now)
  if (runs.unreadable) {
    errors.push(runs.unreadable)
  }
  const queues = await pendingBotQueues(layout, fs)
  if (queues.unreadable) {
    errors.push(queues.unreadable)
  }
  const overdue = await overdueSchedules(layout, fs, now)
  errors.push(...overdue.unreadable)
  const inspect = (path: string) =>
    fs.lstat(path).catch(() => {
      errors.push('Unable to inspect a replay source')
      return null
    })
  const fileHasContent = async (path: string): Promise<boolean> => {
    const info = await inspect(path)
    if (info === null) {
      return false
    }
    const parsed = info.isFile() && !info.isSymbolicLink() ? await readJson(fs, path) : null
    if (parsed === null) {
      errors.push('Unreadable outbox')
      return true
    }
    return Object.keys(parsed).length > 0
  }
  let connectorOutbox = false
  let rebootedTurns = false
  const roots = [
    layout.userDataPath,
    ...layout.profileIds.map((id) => join(layout.userDataPath, 'profiles', id))
  ]
  for (const root of roots) {
    connectorOutbox ||=
      (await fileHasContent(join(root, 'connector-turn-outbox.json'))) ||
      (await fileHasContent(join(root, 'bot-share-phone-credential-outbox.json')))
    const rebooted = join(root, 'agent-hooks', 'last-status.db')
    rebootedTurns ||=
      (await inspect(rebooted)) !== null || (await inspect(`${rebooted}-wal`)) !== null
  }
  const queued = join(layout.orcaHome, 'agent-session-attachments')
  const queuedInfo = await inspect(queued)
  return {
    pendingAutomationRuns: runs.count !== 0,
    ...(runs.retryState ? { retryState: runs.retryState } : {}),
    owedBotMail: queues.count !== 0,
    overdueScheduledAutomations: overdue.overdue || runs.retryState === 'retry',
    rebootedTurns,
    connectorOutbox,
    backgroundQueues: queuedInfo !== null,
    unreadable: errors
  }
}

/** Without paired reader evidence the only supported layout is stand-alone legacy JSON. */
export async function offlineStateSupported(
  layout: AuthoritativeLayout,
  fs: RecoveryFs
): Promise<boolean> {
  if (layout.indexFound || layout.profileIds.length || layout.errors.length) {
    return false
  }
  const legacy = await fs.lstat(join(layout.userDataPath, 'orca-data.json'))
  return (
    !!legacy?.isFile() &&
    !legacy.isSymbolicLink() &&
    !(await fs.lstat(join(layout.userDataPath, 'orca-profile-index.json'))) &&
    !(await fs.lstat(join(layout.userDataPath, 'orca-profile-index.json.bak')))
  )
}

async function selectedLayoutSupported(input: PublicRestoreInput, layout: AuthoritativeLayout) {
  try {
    if (layout.errors.length > 0) {
      return false
    }
    if (
      layout.indexFound ||
      layout.profileIds.length ||
      ('profileAdmission' in input && input.profileAdmission !== undefined)
    ) {
      const { pairedPublicProfiles } = await import('./public-profile-admission.js')
      return await pairedPublicProfiles(input, layout)
    }
    return await offlineStateSupported(layout, input.fs)
  } catch {
    return false
  }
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
    input.installer.ownershipResolved === true &&
    input.installer.uninstallerResolved === true &&
    input.installer.pathsOwned === true &&
    input.installer.writersStopped === true &&
    input.installer.earlyLaunchBlocked === true
  const facts: PublicRestoreFacts = {
    version: version.version,
    unmodifiedPublicBuild: version.unmodified,
    offlineStateSupported: await selectedLayoutSupported(input, layout),
    snapshotVerified: input.verifiedCopy === true,
    snapshotCompatible: input.snapshotCompatible === true,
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
      'Verify the original official package and its paired recovery point',
      'Resolve the authoritative profile index before replacement'
    ])
  }
  if (!facts.offlineStateSupported) {
    return refuse('snapshot uses offline state the public build cannot read', [
      'Verify every profile and its original official recovery point before replacement'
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
  if (findings.retryState) {
    names.push(
      findings.retryState === 'waiting'
        ? 'one-time retry waiting for backoff'
        : 'one-time retry due'
    )
  } else if (findings.pendingAutomationRuns) {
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
