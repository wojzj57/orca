import { createRecoveryAdapter } from './sqlite-adapter'
import { createAndVerifyRecoveryPoint } from './recovery-point'
import { precheckAndSuspend, restoreWithConfirmation } from './recovery-operations'
import { evaluateCompatibility } from './compatibility'
import { verifyAfterRestart } from './restart-verification'

export * from './types'
export { createLocalRecoveryFs } from './local-recovery-fs'
export { sealLatestData, verifySeal } from './sealing'
export { collectInventory, inventoryHash } from './inventory'
export { readManifest, verifyRecoveryPointCopy } from './recovery-manifest'
export {
  precheckAndSuspend,
  restoreWithConfirmation,
  defaultClock,
  sealForRestore
} from './recovery-operations'
export { createAndVerifyRecoveryPoint } from './recovery-point'
export { evaluateCompatibility, verifyConfirmation, differencesHash } from './compatibility'
export { verifyAfterRestart } from './restart-verification'
export {
  evaluatePublicRestore,
  scanReplaySources,
  offlineStateSupported,
  publicRestoreEvidenceHash
} from './public-restore-admission'
export { issueVerifiedRelease, verifyIssuedRelease } from './release-issuance'
export { collectOfflineReplayEvidence, verifyNoPendingReplay } from './replay-evidence'
export { primeStartupControl } from './startup-control-precheck'
export {
  readStartupSuspension,
  SENTINEL_PROTOCOL_V1,
  DECLARED_SENTINEL_BUILDS,
  SUSPENSION_SENTINEL_FILE,
  SUSPENSION_RELEASE_FILE
} from './startup-suspension'
export {
  readSuspensionSentinel,
  suspensionSentinelPath,
  suspensionEvidenceHash
} from './suspension'

export { createRecoveryAdapter }

export const recoveryDataAdapter = {
  createRecoveryAdapter,
  precheckAndSuspend,
  createAndVerifyRecoveryPoint,
  evaluateCompatibility,
  restoreWithConfirmation,
  verifyAfterRestart
}
