// Electron-free data adapter contract. Every path is supplied by the caller; no absolute path
// from a recovery manifest is trusted as a read or write destination.

export const RECOVERY_POINT_LAYOUT = 'orcab-recovery-point-v1' as const
export const SUSPENSION_VERSION = 1 as const

export type RecoveryReason =
  | 'unresolved_layout'
  | 'unsafe_path'
  | 'symlink_in_tree'
  | 'io_error'
  | 'invalid_request'
  | 'insufficient_space'
  | 'copy_unverifiable'
  | 'unknown_compatibility'
  | 'incompatible_target'
  | 'identity_mismatch'
  | 'restart_permission_required'
  | 'pending_replay_risk'
  | 'sealed_state_missing'
  | 'confirmation_required'
  | 'state_changed'
  | 'not_quiescent'
  | 'unsupported_suspension_semantics'
  | 'resume_conflict'
  | 'integrity_failed'
  | 'already_consumed'

export type Ok<T> = { ok: true } & T
export type Refused = { ok: false; reason: RecoveryReason; detail: string }
export type Result<T> = Ok<T> | Refused
export type ListResult<T> = Result<{ value: T }>
export type NoPayloadResult = Result<Record<string, never>>

/** Caller-supplied system adapter; the real host supplies plain fs operations. */
export type RecoveryFileStat = {
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
  size: number
  mtimeMs: number
}

export type RecoveryFs = {
  lstat(path: string): Promise<RecoveryFileStat | null>
  readFile(path: string): Promise<Uint8Array>
  readdir(path: string): Promise<string[]>
  readlink?(path: string): Promise<string>
  /** Exclusive creation; false when the destination already exists. */
  writeNew(path: string, bytes: Uint8Array): Promise<boolean>
  /** Replace a file atomically, refusing to overwrite different existing content. */
  replace(path: string, bytes: Uint8Array): Promise<void>
  /** Atomic publication of a staged file; caller owns containment checks. */
  publish?(stagingPath: string, finalPath: string): Promise<void>
  mkdirp(path: string): Promise<void>
  remove(path: string): Promise<void>
  /** Copy the database family into a staged directory and return a verified self-contained
   *  snapshot with committed WAL content folded in; the source is never opened or mutated. */
  snapshotSqlite?(sourcePath: string, targetPath: string, profileId?: string): Promise<void>
  /** PRAGMA integrity_check plus profile identity for a copied database. */
  verifySqlite?(path: string, expectedProfileId?: string): Promise<boolean>
  /** Read-only query of the verified consistent copy: authoritative automation run payloads. */
  readAutomationRunPayloads?(
    path: string,
    profileId: string
  ): Promise<{ payloads: readonly string[]; unreadable?: string }>
}

export type RecoveryClock = { now(): number; randomId(): string }

export type FreeSpace = { availableBytes(root: string): Promise<number> }

export type DataLayoutInput = {
  userDataPath: string
  orcaHome: string
  recoveryRoot: string
  /** Externally owned roots that participate in business state (attachments, bots, connectors). */
  extraRoots?: readonly string[]
}

export type PrecheckInput = DataLayoutInput & {
  operationId?: string
  sourceBuildId?: string
  /** Installation group's verdict: records, uninstaller and path ownership were resolved. */
  ownershipResolved: boolean
  /** Installation group's verdict: every relevant writer is stopped and cannot restart early. */
  writersStopped: boolean
  /** Build identity of the running client; suspension markers only bind versions that declare support. */
  suspensionSemantics?: SupportedSuspension
  fs: RecoveryFs
  clock?: RecoveryClock
}

export type SupportedSuspension = {
  /** A build that provably reads the suspension sentinel before catch-up launches. */
  buildId: string
  kind: 'sentinel-v1'
}

export type InventoryEntry = {
  /** Relative to its root; never an absolute path. */
  relativePath: string
  root: 'userData' | 'orcaHome' | 'extra'
  rootIndex: number
  kind: RecoveryKind
  size: number
  mtimeMs: number
  sha256: string
  profileId?: string
  /** SQLite primary files are snapshotted; their WAL content is folded into the copy. */
  sqliteGroup?: string
}

export type RecoveryKind =
  | 'sqlite-primary'
  | 'sqlite-wal'
  | 'sqlite-shm'
  | 'sqlite-journal'
  | 'business'
  | 'attachment'
  | 'bot-state'
  | 'connector-state'
  | 'scheduler-state'

export type ExcludedEntry = { relativePath: string; root: InventoryEntry['root']; reason: string }

export type Preflight = {
  profiles: readonly { id: string; storage: 'json-only' | 'sqlite-only' | 'both' | 'neither' }[]
  inventory: readonly InventoryEntry[]
  excluded: readonly ExcludedEntry[]
  totalBytes: number
  /** Hash over the inventory, so later state changes are detectable. */
  inventoryHash: string
}

export type SuspensionHandle = {
  version: typeof SUSPENSION_VERSION
  token: string
  buildId: string | null
  /** Only true for a build that declares sentinel-v1 support. */
  scopesDeclaredSupport: boolean
  /** Always false: a marker cannot prove external writers, bot mail or connectors stopped. */
  provesWritersStopped: false
  sentinelPath?: string
}

export type PrecheckOk = {
  preflight: Preflight
  suspension: SuspensionHandle
  /** Offline verification only; the caller still needs post-startup business verification. */
  verification: 'pre-start-offline'
}

export type RecoveryPointInput = DataLayoutInput & {
  fs: RecoveryFs
  freeSpace: FreeSpace
  clock?: RecoveryClock
  /** Create a fresh point, or continue an interrupted one by id. */
  recoveryPointId?: string
  /** Inject a failure at a copy boundary to prove resumability. */
  failAfterCopies?: number
}

export type RecoveryPoint = {
  id: string
  layout: typeof RECOVERY_POINT_LAYOUT
  manifestPath: string
  progressPath: string
  createdAt: number
  inventoryHash: string
  totalBytes: number
  entryCount: number
}

export type RecoveryPointOk = { recoveryPoint: RecoveryPoint; copies: number }

export type TargetBuild = {
  buildId: string
  /** Known schema versions and feature names this build can read. */
  schemaVersions: readonly number[]
  featureSet: readonly string[]
  suspensionSemantics?: SupportedSuspension
  publicCopyAdmission?: { buildId: string; snapshotId: string; inventoryHash: string }
  /** The target must not replay pending automation runs or undelivered messages at first start. */
  noReplayGuarantee: boolean
}

export type LatestState = {
  /** Hash of the current inventory at evaluation time. */
  inventoryHash: string
  /** Unix ms of the newest business record; shown to the user with the differences. */
  newestRecordAt: number
  knownSchemaVersion?: number
  profileIds: readonly string[]
  /** Identity domains (account/user ids) that must not be crossed. */
  identityDomains: readonly string[]
  /** Explicit evidence there is no pending automation run or undelivered message. */
  noPendingReplay?: boolean
}

export type CompatibilityInput = {
  recoveryPoint: RecoveryPoint
  /** Verified copy of the recovery point, checked before this evaluation. */
  verifiedCopy: boolean
  target: TargetBuild
  latest: LatestState
  /** Identity domains of the candidate snapshot. */
  snapshot: {
    schemaVersion?: number
    profileIds: readonly string[]
    identityDomains: readonly string[]
    newestRecordAt: number
    featureSet: readonly string[]
  }
  /** Hash of the differences presented to the user; confirmation binds to it. */
  differencesHash?: string
}

export type CompatibilityVerdict = 'reuse_latest' | 'require_confirmation' | 'refuse'

export type Difference = { path: string; kind: string; at: number; delta: string }

export type CompatibilityOk = {
  verdict: CompatibilityVerdict
  differences: readonly Difference[]
  differencesHash: string
  reason: RecoveryReason | null
  /** True only for a target whose first start cannot replay pending work. */
  restartPermission: 'declared' | 'refused'
}

export type Confirmation = {
  explicit: true
  /** Binds the target build. */
  targetBuildId: string
  /** Binds the snapshot to restore. */
  recoveryPointId: string
  /** Binds the exact sealed differences the user saw. */
  differencesHash: string
  /** Binds the seal of the newest data. */
  sealId: string
  acknowledgedAt: number
}

export type RestoreInput = DataLayoutInput & {
  fs: RecoveryFs
  freeSpace: FreeSpace
  clock?: RecoveryClock
  recoveryPoint: RecoveryPoint
  target: TargetBuild
  /** Compatibility verdict this restore implements; refuse aborts, reuse_latest replaces nothing. */
  verdict: CompatibilityVerdict
  /** Admitted restart permission from the adopted compatibility plan; refuse never bypasses it. */
  restartPermission: 'declared'
  /** Hash of the differences presented to the user; confirmation binds to it. */
  differences: readonly Difference[]
  /** Most recent business record time, shown with the differences. */
  newestRecordAt: number
  /** Identity domains of the candidate snapshot; a mismatch refuses identity crossing. */
  snapshotIdentityDomains: readonly string[]
  /** Explicit evidence no pending automation run or undelivered message can be replayed. */
  noPendingReplay: boolean
  confirmation?: Confirmation
  /** Verified copy checks and quiescence are re-evaluated immediately before the first write. */
  verifiedCopy: boolean
  writersStopped: boolean
  inventoryHash: string
  /** Seal produced by sealLatestData; also the value confirmation binds to. */
  seal?: Seal
  /** Hash of the sealed latest data; checked against the seal before any restore. */
  sealInventoryHash?: string
  /** Inject a failure after sealing but before restoring. */
  failAfterSeal?: boolean
  /** Inject a power loss after N restore writes. */
  failAfterEntries?: number
}

export type RestoreOk = {
  verdict: CompatibilityVerdict
  sealed: Seal | null
  restoredFiles: number
  suspension: SuspensionHandle
  verification: 'pre-start-offline'
}

export type SealInput = DataLayoutInput & {
  fs: RecoveryFs
  freeSpace: FreeSpace
  clock?: RecoveryClock
  recoveryPoint: RecoveryPoint
  /** Hash of the latest retained data; a seal may keep newer records than the recovery point. */
  inventoryHash?: string
  differenceHash: string
  /** Injection point for power-loss mid-seal. */
  failAfterEntries?: number
  sealId?: string
}

export type Seal = {
  id: string
  manifestPath: string
  inventoryHash: string
  differenceHash: string
  createdAt: number
  entryCount: number
}

export type SealOk = { seal: Seal; entries: number }

/** A completed or cancelled operation must release its handle without silently unpausing. */
export type SuspensionDisposition = {
  handle: SuspensionHandle
  outcome: 'cancel' | 'fail' | 'complete'
  /** Only 'complete' after post-startup verification; never automatic. */
  release: 'explicit' | 'none'
}

export type RestartCheckInput = DataLayoutInput & {
  fs: RecoveryFs
  recoveryPoint: RecoveryPoint
  suspension: SuspensionHandle
  /** Post-startup business checks supplied by the caller, not byte-level comparison. */
  businessChecks: readonly { name: string; passed: boolean }[]
  /** A normal restart's writable database may legitimately differ and hold WAL/SHM files. */
  writableDatabaseChanged?: boolean
}

export type RestartCheckOk = {
  verdict: 'consistent' | 'inconsistent' | 'refused'
  checks: readonly { name: string; passed: boolean; detail: string }[]
  disposition?: SuspensionDisposition
}
