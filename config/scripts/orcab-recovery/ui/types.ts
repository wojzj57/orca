// Types and small samples for the Orcab recovery UI handoff. Pure data: no OS, fs or process access.

export const RECOVERY_UI_TITLE = 'Orcab 恢复'
export const RECOVERY_TARGET_IDS = ['official', 'previousFork'] as const
export type RecoveryTargetId = (typeof RECOVERY_TARGET_IDS)[number]

export type RecoveryStep =
  | 'registercheck'
  | 'packageverify'
  | 'suspend'
  | 'recoveryPoint'
  | 'compatibility'
  | 'confirmation'
  | 'switch'
  | 'restartcheck'
  | 'done'

export type RecoveryVerdict = 'reuse_latest' | 'require_confirmation' | 'refuse'
export type RecoveryResult = 'in-progress' | 'succeeded' | 'refused' | 'failed'

export type RecoveryDifference = {
  path: string
  kind: string
  at: number | string
  delta?: string
}

/** One selectable recovery target, as reported by the backend's list/inventory. */
export type RecoveryTargetOption = {
  id: RecoveryTargetId
  /** 'officialBaseline' | 'verifiedFork'. */
  kind: string
  version: string
  displayName: string
  /** UTC millisecond ISO of the backup capture. */
  capturedAt: string
  signature: string
  sha256?: string
  verified: boolean
  /** Non-empty when the backend refuses to offer this target. */
  unavailableReason: string | null
  /** Data impact text from the backend, never inferred by the UI. */
  dataImpact: string | null
}

/** Resumable transaction state (recovery-state.json), from the backend only. */
export type RecoveryStatus = {
  step: RecoveryStep
  result: RecoveryResult
  operationId?: string
  targetId?: RecoveryTargetId
  updatedAt?: string
  refusal?: { code: string; details: string[]; hard: boolean; at?: string } | null
  confirmation?: {
    required: boolean
    snapshotId: string
    targetId: RecoveryTargetId
    targetVersion: string
    differencesHash: string
    differences: RecoveryDifference[]
    newestRecordAt: number | string | null
    sealId: string
    reason: string | null
  } | null
  compatibility?: { verdict: RecoveryVerdict; differencesHash?: string } | null
  seal?: { id?: string } | null
}

/** outcome of runRecoveryEntry; ok:true is the only success the UI may display. */
export type RecoveryOutcome = {
  ok: boolean
  code?: string | null
  details?: string[]
  hard?: boolean
  confirmation?: RecoveryStatus['confirmation'] | null
  state?: RecoveryStatus | null
  mode?: string
  actions?: unknown[]
}

export type RecoverySnapshot = {
  selectionId?: string
  pendingCancellation?: { targetId: RecoveryTargetId; version: string; canCancel: boolean }
  targets: RecoveryTargetOption[]
  status: RecoveryStatus | null
  /** 'preflight' gate reasons from the backend; UI shows them as unavailable reasons. */
  problems?: string[]
}

/** The exact restricted operations the UI may call; no argv, paths, adapters or commands. */
export type RecoveryOperations = {
  snapshot: () => Promise<RecoverySnapshot>
  run: (request: {
    selectionId?: string
    targetId: RecoveryTargetId
    confirmation?: RecoveryConfirmation
  }) => Promise<RecoveryOutcome>
  cancel: (request?: { selectionId: string }) => Promise<RecoveryOutcome>
  progress?: (event: RecoveryProgressEvent) => void
}

/** Explicit confirmation is built from backend-provided fields; the UI never invents a token. */
export type RecoveryConfirmation = {
  explicit: true
  snapshotId: string
  targetId: RecoveryTargetId
  targetVersion: string
  acknowledgedAt: string
  differencesHash: string
  sealId: string
  token: string
}

export type RecoveryProgressEvent = {
  step: RecoveryStep | 'idle' | 'cancelled'
  message: string
  /** Backend outcome behind this event; the UI must not claim success without ok:true. */
  outcome?: RecoveryOutcome | null
}

/** Native dialog host, injected by the standalone entry; default is a refusal. */
export type RecoveryDialogHost = {
  show: (request: RecoveryDialogRequest) => Promise<RecoveryDialogResponse>
}

export type RecoveryDialogAction = {
  id: 'selectTarget' | 'cancelPending' | 'confirm' | 'cancel' | 'close' | 'interrupt'
  label: string
  /** Present for selectTarget and cancelPending, bound to a backend target id. */
  targetId?: RecoveryTargetId
}

export type RecoveryDialogRequest = {
  title: string
  /** Trusted backend context the dialog host binds into any authorization it mints. */
  context?: RecoveryDialogContext
  heading: string
  body: string[]
  actions: RecoveryDialogAction[]
  /** A distinct final-state marker for tests and accessibility. */
  state: 'choose' | 'progress' | 'confirm' | 'result' | 'error'
  targetId?: RecoveryTargetId
}

export type RecoveryDialogResponse = {
  actionId: RecoveryDialogAction['id'] | null
  /** Bound to a backend-reported target id, for target-specific actions. */
  targetId?: RecoveryTargetId
  /** Explicitly separates cancellation, an informational progress update and submit authorization. */
  kind?: 'cancel' | 'progress' | 'authorize'
  /** One-time authorization, minted only for an affirmative action on this exact request. */
  authorization?: RecoverySubmitAuthorization
}

/** One-time authorization bound to the trusted operation id, target and current state fingerprint. */
export type RecoverySubmitAuthorization = {
  nonce: string
  kind: 'selectTarget' | 'cancelPending' | 'confirm'
  targetId: RecoveryTargetId
  operationId?: string
  selectionId?: string
  /** Fingerprint of the backend state at authorization time; stale values must be re-evaluated. */
  stateFingerprint: string
  /** Snapshot confirmations additionally bind recovery point, differences and the latest-data seal. */
  snapshotId?: string
  differencesHash?: string
  sealId?: string
}

export type RecoveryDialogContext = {
  selectionId?: string
  operationId?: string
  stateFingerprint?: string
  snapshotId?: string
  differencesHash?: string
  sealId?: string
}

export type RunRecoveryUIOptions = {
  operations: RecoveryOperations
  dialog: RecoveryDialogHost
  /** Backend-confirmation token builder; the UI never computes tokens itself. */
  buildConfirmation?: (input: {
    targetId: RecoveryTargetId
    operationId: string
    acknowledgedAt: string
    snapshotId: string
    differencesHash: string
    targetVersion: string
    sealId: string
  }) => RecoveryConfirmation | null
  now?: () => string
  maxIterations?: number
}

export type RecoveryUIResult = {
  ok: boolean
  reason: string
  steps: RecoveryProgressEvent[]
}

// Sample for the main integration group (types only, no behavior):
// const ui: RunRecoveryUIOptions = {
//   operations: { snapshot, run, cancel, progress },
//   dialog: { show: (request) => nativeDialog(request) },
//   buildConfirmation: (input) => entryBuildConfirmation(input)
// }
// const result: RecoveryUIResult = await runRecoveryUI(ui)
