import type { StartupControlReader } from './startup-control-precheck'

export type StartupSideEffect =
  | 'scheduleRebootRecovery'
  | 'recoverRebootedTerminalTurns'
  | 'botItemsStartRecovery'
  | 'slackDrainStartRecovery'
  | 'usageLimitContinueStart'
  | 'workspaceCleanupRunner'
  | 'agentCliAutoUpdate'
  | 'connectorConnect'
  | 'finishInterruptedWorktreeRemovals'
  | 'chatJournalServing'

/** Work a suspended switch must not start: it repeats cut turns, owed mail or background jobs. */
export const REPLAY_CAPABLE_SIDE_EFFECTS: readonly StartupSideEffect[] = [
  'scheduleRebootRecovery',
  'recoverRebootedTerminalTurns',
  'botItemsStartRecovery',
  'slackDrainStartRecovery',
  'usageLimitContinueStart',
  'workspaceCleanupRunner',
  'agentCliAutoUpdate',
  'finishInterruptedWorktreeRemovals'
]

export type StartupSideEffectDecision = {
  effect: StartupSideEffect
  admitted: boolean
  reason:
    | 'no-suspension'
    | 'suspended'
    | 'not-replay-capable'
    | 'explicit-release'
    | 'unsupported-sentinel'
    | 'unprimed'
}

export type StartupControl = {
  active: boolean
  declaredSupport: boolean
  explicitRelease: boolean
  evidenceVerified: boolean
  reasons: readonly string[]
}

let primed: { reader: StartupControlReader; recoveryRoot: string } | null = null

/** Called once by the async startup precheck before any replay-capable task is admitted. */
export function installStartupControl(reader: StartupControlReader, recoveryRoot: string): void {
  primed = { reader, recoveryRoot }
}

export function resetStartupControlForTests(): void {
  primed = null
}

export function startupSideEffectDecision(
  effect: StartupSideEffect,
  recoveryRoot = primed?.recoveryRoot
): StartupSideEffectDecision {
  const current = primed
  if (!current || recoveryRoot === undefined || current.recoveryRoot !== recoveryRoot) {
    return { effect, admitted: false, reason: 'unprimed' }
  }
  const control = current.reader.read(recoveryRoot)
  if (!control.active) {
    return { effect, admitted: true, reason: 'no-suspension' }
  }
  if (!REPLAY_CAPABLE_SIDE_EFFECTS.includes(effect)) {
    return { effect, admitted: true, reason: 'not-replay-capable' }
  }
  if (!control.declaredSupport) {
    return { effect, admitted: false, reason: 'unsupported-sentinel' }
  }
  if (control.explicitRelease) {
    return { effect, admitted: true, reason: 'explicit-release' }
  }
  return { effect, admitted: false, reason: 'suspended' }
}

/** True only while a primed, declared-support suspension is active and not explicitly released. */
export function startupSuspensionIsActive(recoveryRoot?: string): boolean {
  const current = primed
  if (!current || (recoveryRoot !== undefined && current.recoveryRoot !== recoveryRoot)) {
    return false
  }
  const control = current.reader.read(recoveryRoot ?? current.recoveryRoot)
  return control.active && control.declaredSupport && !control.explicitRelease
}

export function startupAllowsReplayCapableWork(
  effect: StartupSideEffect,
  recoveryRoot?: string
): boolean {
  if (!REPLAY_CAPABLE_SIDE_EFFECTS.includes(effect)) {
    return true
  }
  return !startupSuspensionIsActive(recoveryRoot)
}

/** Single primed-control verdict used by both scheduler wiring and startup side effects. */
export function startupSuspendsAutomationLaunches(recoveryRoot?: string): boolean {
  return !startupSideEffectDecision('scheduleRebootRecovery', recoveryRoot).admitted
}

export function startupControlState(recoveryRoot = primed?.recoveryRoot): StartupControl {
  const current = primed
  if (!current || recoveryRoot === undefined || current.recoveryRoot !== recoveryRoot) {
    return {
      active: true,
      declaredSupport: false,
      explicitRelease: false,
      evidenceVerified: false,
      reasons: ['startup control was not primed before admission']
    }
  }
  const snapshot = current.reader.read(recoveryRoot)
  return {
    active: snapshot.active,
    declaredSupport: snapshot.declaredSupport,
    explicitRelease: snapshot.explicitRelease,
    evidenceVerified: snapshot.evidenceVerified,
    reasons: snapshot.reasons
  }
}
