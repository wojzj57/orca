// Runtime binding to the data group's offline adapter (src/main/orcab-recovery/data/).
// The recovery entry loads the packaged implementation; no cross-worktree path, no Electron,
// no in-use Orca client. A missing/failed/unknown step is always a hard stop.

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const DATA_ADAPTER_MODULE = 'src/main/orcab-recovery/data/index'
export const ENTRY_POINTS = [
  'precheckAndSuspend',
  'createAndVerifyRecoveryPoint',
  'evaluateCompatibility',
  'restoreWithConfirmation',
  'verifyAfterRestart',
  'evaluatePublicRestore'
]

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Only exact {ok:true,...} results pass; ok:false, permission denials and unknowns refuse. */
function normalizeResult(value, label) {
  if (!isRecord(value) || value.ok !== true) {
    return {
      ok: false,
      reason: 'adapter-failed',
      detail: `${label}: ${isRecord(value) && value.reason ? `${value.reason}: ${value.detail ?? ''}`.trim() : 'unknown or refused result'}`
    }
  }
  return value
}

/**
 * Loads and wraps the real implementation. `load` is injectable for isolated tests; production
 * passes no loader and requires the exact module resolved beside the packaged entry.
 */
export async function createDataAdapterRuntime({
  entryRoot,
  load,
  fs,
  freeSpace,
  clock,
  businessChecks = [],
  suspensionSemantics,
  targetBuild,
  latestState,
  snapshot
} = {}) {
  if (typeof entryRoot !== 'string' || entryRoot.length === 0) {
    return { ok: false, reason: 'Data adapter runtime needs an explicit entryRoot.' }
  }
  const modulePath = resolve(entryRoot, DATA_ADAPTER_MODULE)
  let implementation
  try {
    implementation = load ? await load(modulePath) : await import(pathToFileURL(modulePath).href)
  } catch (error) {
    return { ok: false, reason: `Cannot load packaged data adapter: ${error.message}` }
  }
  const factory = implementation?.createOrcabDataAdapter ?? implementation?.default
  if (typeof factory !== 'function') {
    return { ok: false, reason: 'Packaged data adapter exports no factory.' }
  }
  let module
  try {
    module = await factory({ fs, freeSpace, clock })
  } catch (error) {
    return { ok: false, reason: `Data adapter factory failed: ${error.message}` }
  }
  // The real factory owns the local fs/free-space adapters; test injection must be real-shaped.
  const isFs = (value) => isRecord(value) && typeof value.readFile === 'function'
  const isFreeSpace = (value) => isRecord(value) && typeof value.availableBytes === 'function'
  const realFs = isFs(module?.fs) ? module.fs : isFs(fs) ? fs : null
  const realFreeSpace = isFreeSpace(module?.freeSpace)
    ? module.freeSpace
    : isFreeSpace(freeSpace)
      ? freeSpace
      : null
  if (!realFs || !realFreeSpace) {
    return {
      ok: false,
      reason: 'The packaged data adapter did not supply real fs/freeSpace adapters.'
    }
  }
  const missing = ENTRY_POINTS.filter((name) => typeof module?.[name] !== 'function')
  if (missing.length > 0) {
    return { ok: false, reason: `Packaged data adapter is missing ${missing.join(', ')}.` }
  }
  const call = async (name, args) => {
    try {
      return normalizeResult(await module[name](args), name)
    } catch (error) {
      return {
        ok: false,
        reason: 'adapter-failed',
        detail: `${name}: ${error?.message ?? String(error)}`
      }
    }
  }
  return {
    ok: true,
    productionReady: true,
    precheckAndSuspend: ({
      operationId,
      paths,
      suspensionScope,
      ownershipResolved,
      writersStopped,
      suspensionToken
    }) =>
      call('precheckAndSuspend', {
        ...paths,
        operationId,
        ownershipResolved: ownershipResolved === true,
        writersStopped: writersStopped === true,
        suspensionSemantics:
          suspensionScope === 'supported-version' ? suspensionSemantics : undefined,
        suspensionToken,
        fs: realFs,
        clock
      }),
    createAndVerifyRecoveryPoint: (args) =>
      call('createAndVerifyRecoveryPoint', {
        ...args.paths,
        operationId: args.operationId,
        recoveryPointId: args.resumeFromId ?? undefined,
        suspensionToken: args.suspensionToken,
        fs: realFs,
        freeSpace: realFreeSpace,
        clock
      }),
    evaluateCompatibility: (args) =>
      call('evaluateCompatibility', {
        recoveryPoint: args.recoveryPoint ?? {
          id: args.recoveryPointId,
          inventoryHash: args.inventoryHash
        },
        verifiedCopy: args.verifiedCopy === true,
        target: targetBuild,
        latest: {
          ...latestState,
          inventoryHash: args.inventoryHash ?? latestState?.inventoryHash
        },
        snapshot
      }),
    restoreWithConfirmation: (args) =>
      call('restoreWithConfirmation', {
        ...args.paths,
        fs: realFs,
        freeSpace: realFreeSpace,
        clock,
        recoveryPoint: {
          id: args.recoveryPointId,
          manifestPath: args.manifestPath,
          inventoryHash: args.inventoryHash
        },
        target: targetBuild,
        verdict: args.verdict,
        restartPermission: args.restartPermission,
        differences: args.differences,
        newestRecordAt: args.newestRecordAt,
        snapshotIdentityDomains: args.snapshotIdentityDomains,
        noPendingReplay: args.noPendingReplay === true,
        seal: args.seal,
        sealInventoryHash: args.seal?.inventoryHash,
        confirmation: args.confirmation,
        verifiedCopy: args.verifiedCopy === true,
        writersStopped: args.writersStopped === true,
        inventoryHash: args.inventoryHash,
        differencesHash: args.differencesHash,
        sealId: args.sealId
      }),
    verifyAfterRestart: (args) =>
      call('verifyAfterRestart', {
        ...args.paths,
        fs: realFs,
        recoveryPoint: { id: args.recoveryPointId, manifestPath: args.manifestPath },
        suspension: args.suspension,
        businessChecks
      }),
    evaluatePublicRestore: (args) => call('evaluatePublicRestore', { ...args, fs: realFs }),
    issueVerifiedRelease: (args) => call('issueVerifiedRelease', { ...args, fs: realFs }),
    verifyIssuedRelease: (args) => call('verifyIssuedRelease', { ...args, fs: realFs }),
    releaseSuspension: (args) => call('releaseSuspension', { ...args, fs: realFs, clock })
  }
}
