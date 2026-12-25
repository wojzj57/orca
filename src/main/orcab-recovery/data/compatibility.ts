import { sha256 } from './local-recovery-fs'
import type { CompatibilityInput, CompatibilityOk, Difference, RestoreInput } from './types'

/** Only declared facts permit carrying the latest data forward; anything unknown refuses. */
export function evaluateCompatibility(input: CompatibilityInput): CompatibilityOk {
  const { target, latest, snapshot } = input
  const differences: Difference[] = []
  for (const feature of snapshot.featureSet) {
    if (!target.featureSet.includes(feature)) {
      differences.push({
        path: feature,
        kind: 'feature',
        at: 0,
        delta: 'target lacks this feature'
      })
    }
  }
  if (latest.newestRecordAt !== snapshot.newestRecordAt) {
    differences.push({
      path: 'newest-record',
      kind: 'time',
      at: latest.newestRecordAt,
      delta: `latest ${latest.newestRecordAt}, snapshot ${snapshot.newestRecordAt}`
    })
  }
  const differencesHash = sha256(Buffer.from(JSON.stringify(differences)))
  const outcome = (
    verdict: CompatibilityOk['verdict'],
    reason: CompatibilityOk['reason']
  ): CompatibilityOk => ({
    verdict,
    differences,
    differencesHash,
    reason,
    restartPermission: target.noReplayGuarantee ? 'declared' : 'refused'
  })
  if (!input.verifiedCopy) {
    return outcome('refuse', 'copy_unverifiable')
  }
  const schema = snapshot.schemaVersion ?? latest.knownSchemaVersion
  if (
    schema === undefined ||
    !target.schemaVersions.includes(schema) ||
    (latest.knownSchemaVersion !== undefined && latest.knownSchemaVersion !== schema)
  ) {
    return outcome('refuse', 'unknown_compatibility')
  }
  if (
    !sameSet(latest.profileIds, snapshot.profileIds) ||
    !sameSet(latest.identityDomains, snapshot.identityDomains)
  ) {
    return outcome('refuse', 'identity_mismatch')
  }
  if (!target.noReplayGuarantee || target.suspensionSemantics?.buildId !== target.buildId) {
    return outcome('refuse', 'restart_permission_required')
  }
  if (latest.noPendingReplay !== true) {
    return outcome('refuse', 'pending_replay_risk')
  }
  if (!snapshot.featureSet.every((feature) => target.featureSet.includes(feature))) {
    return outcome('refuse', 'incompatible_target')
  }
  const noDifferences =
    differences.length === 0 && latest.inventoryHash === input.recoveryPoint.inventoryHash
  return outcome(
    noDifferences ? 'reuse_latest' : 'require_confirmation',
    noDifferences ? null : 'confirmation_required'
  )
}

export function verifyConfirmation(input: RestoreInput): string | null {
  const confirmation = input.confirmation
  const planHash = differencesHash(input.differences)
  if (!confirmation || confirmation.explicit !== true) {
    return 'Explicit confirmation is required'
  }
  if (confirmation.targetBuildId !== input.target.buildId) {
    return 'Confirmation binds a different target'
  }
  if (confirmation.recoveryPointId !== input.recoveryPoint.id) {
    return 'Confirmation binds a different recovery point'
  }
  if (confirmation.differencesHash !== planHash) {
    return 'Confirmation binds different differences'
  }
  if (!input.seal || confirmation.sealId !== input.seal.id) {
    return 'Confirmation does not bind a verified seal'
  }
  return null
}

export function differencesHash(differences: readonly Difference[]): string {
  return sha256(Buffer.from(JSON.stringify(differences)))
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && [...left].sort().join('|') === [...right].sort().join('|')
}
