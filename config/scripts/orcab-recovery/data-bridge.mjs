import { startupAlreadyAccepted } from '../../../src/main/orcab-recovery/data/first-start.ts'
import * as checkpoint from '../../../src/main/orcab-recovery/data/release-checkpoint.ts'
import { profileCapability } from './official-profile-pair.mjs'
import { join, resolve } from 'node:path'
import { transferHistory } from './recovery-history.mjs'
import { acquireRecoveryMaintenance } from './recovery-maintenance.mjs'
import * as issuance from '../../../src/main/orcab-recovery/data/release-issuance.ts'
import { verifyCommittedRestore } from '../../../src/main/orcab-recovery/data/recovery-operations.ts'
import { captureBusinessExpectation } from '../../../src/main/orcab-recovery/data/restart-verification.ts'
import * as data from '../../../src/main/orcab-recovery/data/index.ts'
import { readAuthoritativeLayout } from '../../../src/main/orcab-recovery/data/authoritative-layout.ts'
import * as manifestFiles from '../../../src/main/orcab-recovery/data/recovery-manifest.ts'
import * as transaction from '../../../src/main/orcab-recovery/data/restore-transaction.ts'
import { evidenceDigest } from './recovery-evidence.mjs'

const { bound, encode, operationPath, read } = checkpoint
const { markRecoveryWrite, recordSuspension, verifyRecoveryWrite } = issuance
const { cancelVerifiedSuspension, verifyCompletedReceipt, verifyStartupDisposition } = issuance
const { entryKey, copyPath, manifestPath } = manifestFiles
const { readTransaction, restoreTransactionPath, restoreTargets } = transaction

const suspensionSemantics = {
  kind: data.SENTINEL_PROTOCOL_V1,
  buildId: 'orcab-recovery-sentinel-v1'
}
const refuse = (detail) => ({ ok: false, reason: 'verification-failed', detail })

// Present the verified copies at their logical locations without reopening live business files.
function copyView(fs, paths, manifest) {
  const files = new Map()
  for (const entry of manifest.entries) {
    const root =
      entry.root === 'userData'
        ? paths.userDataPath
        : entry.root === 'orcaHome'
          ? paths.orcaHome
          : null
    if (!root) {
      throw new Error('Unknown recovery root.')
    }
    files.set(
      resolve(root, entry.relativePath),
      copyPath(paths.recoveryRoot, manifest.id, entryKey(entry))
    )
  }
  function mapped(path) {
    const target = files.get(resolve(path))
    if (!target) {
      throw new Error('Missing snapshot entry.')
    }
    return target
  }
  return {
    ...fs,
    readFile: (path) => fs.readFile(mapped(path)),
    lstat: (path) => {
      const target = files.get(resolve(path))
      return target ? fs.lstat(target) : Promise.resolve(null)
    },
    readdir: async (path) => {
      const prefix = `${resolve(path)}\\`
      return [
        ...new Set(
          [...files.keys()]
            .filter((name) => name.startsWith(prefix))
            .map((name) => name.slice(prefix.length).split('\\')[0])
        )
      ]
    },
    snapshotSqlite: (source, target, id) => fs.snapshotSqlite(mapped(source), target, id)
  }
}

async function scan(paths, fs, entries) {
  const layout = await readAuthoritativeLayout({ ...paths, fs })
  if (layout.errors.length) {
    return refuse(layout.errors.join(', '))
  }
  const findings = await data.scanReplaySources({ layout, fs, now: Date.now() })
  if (findings.retryState) {
    return refuse(
      findings.retryState === 'waiting'
        ? 'A one-time start retry is waiting for backoff.'
        : 'A one-time start retry is due.'
    )
  }
  if (findings.unreadable.length || Object.values(findings).some((value) => value === true)) {
    return refuse(`Pending or unreadable replay sources: ${JSON.stringify(findings)}`)
  }
  try {
    const { compatibilityFacts } =
      await import('../../../src/main/orcab-recovery/data/compatibility-layout.ts')
    return { ok: true, findings, facts: await compatibilityFacts(layout, fs, entries) }
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'Unreadable profile layout.')
  }
}

async function readPersistedIntent(root, fs) {
  const load = async (file) => JSON.parse(Buffer.from(await fs.readFile(file)).toString('utf8'))
  const recovery = join(root, 'recovery-state.json')
  const installer = join(root, 'registration-guard.json')
  if (await fs.lstat(recovery)) {
    const state = await load(recovery)
    return state.attempts?.switch === 1 &&
      ((state.step === 'restartcheck' && state.result === 'in-progress') ||
        (state.step === 'done' && ['in-progress', 'succeeded'].includes(state.result)))
      ? state
      : null
  }
  const guard = await load(installer)
  return guard.consumed === true && !guard.rollback ? guard : null
}

export function createOrcabDataAdapter() {
  const { fs, freeSpace } = data.createRecoveryAdapter()
  async function inspectLive({ paths }) {
    const result = await data.collectInventory(paths, fs)
    if (!result.ok) {
      return result
    }
    const { inventory, inventoryHash } = result.preflight
    const report = await scan(paths, fs, inventory)
    return { ...report, inventoryHash, inventory }
  }
  async function inspectCopy({ paths, recoveryPoint }) {
    if (!/^[a-z0-9-]+$/i.test(recoveryPoint?.id ?? '')) {
      return refuse('Invalid snapshot id.')
    }
    const path = manifestPath(paths.recoveryRoot, recoveryPoint.id)
    const manifest = await data.readManifest(fs, path)
    if (
      !manifest ||
      manifest.id !== recoveryPoint.id ||
      manifest.inventoryHash !== recoveryPoint.inventoryHash ||
      (await data.verifyRecoveryPointCopy(fs, paths.recoveryRoot, manifest))
    ) {
      return refuse('Snapshot is unverifiable.')
    }
    const summary = await scan(paths, copyView(fs, paths, manifest), manifest.entries)
    return { ...summary, manifest }
  }
  async function retire({ paths, sourceBuildId, successor }) {
    let lease
    try {
      if (
        successor?.targetId === 'currentFork' &&
        ((await fs.lstat(operationPath(paths.recoveryRoot))) ||
          (await fs.lstat(join(paths.recoveryRoot, 'orcab-history-transfer.json'))))
      ) {
        lease = await acquireRecoveryMaintenance(paths.userDataPath)
      }
      const outcome = await transferHistory({
        paths,
        sourceBuildId,
        successor,
        fs,
        verify: verifyStartupDisposition,
        startupAccepted: startupAlreadyAccepted
      })
      lease?.assertActive()
      return outcome
    } finally {
      lease?.release()
    }
  }
  async function finalCheck(args) {
    const journal = await readPersistedIntent(args.recoveryRoot, fs)
    const intent = journal?.intent
    if (
      !intent?.expectation ||
      intent.operationId !== args.operationId ||
      (intent.target?.version ?? journal.installVersion) !== args.expectedBuildId ||
      evidenceDigest(intent) !== args.intentDigest ||
      !(await args.checkWriters?.())
    ) {
      return false
    }
    const live = await inspectLive({ paths: args })
    const check = await data.verifyAfterRestart({
      ...intent,
      fs,
      userDataPath: args.userDataPath,
      orcaHome: args.orcaHome,
      recoveryRoot: args.recoveryRoot,
      businessChecks: [{ name: 'replay-free-inventory', passed: live.ok === true }]
    })
    const rows = check.checks.filter((row) => row.name === 'live-business-state')
    return (
      check.verdict === 'consistent' &&
      rows.length === 1 &&
      rows[0].passed === true &&
      (await args.checkWriters())
    )
  }
  return {
    fs,
    freeSpace,
    suspensionSemantics,
    inspectCopy,
    inspectLive,
    retire,
    recordSuspension: (args) => recordSuspension({ ...args, fs }),
    verifyCompletedReceipt: (args) => verifyCompletedReceipt({ ...args.paths, ...args, fs }),
    verifyRecoveryWrite: (args) => verifyRecoveryWrite({ ...args.paths, ...args, fs }),
    captureBusinessExpectation: (args) => captureBusinessExpectation({ ...args, fs }),
    markRecoveryWrite: (args) => markRecoveryWrite({ ...args.paths, ...args, fs }),
    releaseSuspension: async (args) => {
      const sentinel = await data.readSuspensionSentinel(fs, args.paths.recoveryRoot)
      if (
        !sentinel ||
        sentinel.token !== args.token ||
        sentinel.operationId !== args.operationId ||
        sentinel.buildId !== args.expectedBuildId
      ) {
        return refuse('Suspension ownership changed.')
      }
      return cancelVerifiedSuspension({ ...args.paths, ...args, fs })
    },
    precheckAndSuspend: async (args) => {
      if (args.suspensionToken) {
        const state = await data.readSuspensionSentinel(fs, args.recoveryRoot)
        const inventory = await data.collectInventory(args, fs)
        if (
          !inventory.ok ||
          state?.token !== args.suspensionToken ||
          state.operationId !== args.operationId ||
          state.buildId !== args.expectedBuildId
        ) {
          return refuse('Resume authorization mismatch.')
        }
        if (args.pendingTransfer) {
          const expected = data.suspensionEvidenceHash({
            ownershipResolved: true,
            writersStopped: true,
            inventoryHash: inventory.preflight.inventoryHash,
            noReplayGuarantee: false,
            buildId: args.expectedBuildId
          })
          if (state.evidenceHash !== expected) {
            return refuse('Archived suspension changed.')
          }
          const input = { ...args, fs, token: state.token }
          const record = await read(fs, operationPath(args.recoveryRoot))
          if (record ? !(await bound(fs, input)) : !(await recordSuspension(input)).ok) {
            return refuse('Transition does not own the suspension.')
          }
        }
        return {
          ok: true,
          preflight: inventory.preflight,
          layoutOwnership: {
            resolved: true,
            identityDomains: inventory.preflight.profiles.map((p) => p.id)
          },
          suspension: { ...state, scopesDeclaredSupport: true }
        }
      }
      const value = await data.precheckAndSuspend({ ...args, fs })
      if (!value.ok) {
        return value
      }
      return {
        ...value,
        layoutOwnership: {
          resolved: args.ownershipResolved,
          roots: ['userData', 'orcaHome'],
          identityDomains: value.preflight.profiles.map((p) => p.id)
        }
      }
    },
    ...createRecoveryPointOperations(fs, freeSpace, inspectLive, inspectCopy),
    ...createReleaseOperations(fs, finalCheck)
  }
}

function createRecoveryPointOperations(fs, freeSpace, inspectLive, inspectCopy) {
  return {
    createAndVerifyRecoveryPoint: async (args) => {
      const value = await data.createAndVerifyRecoveryPoint({ ...args, fs, freeSpace })
      if (!value.ok) {
        return value
      }
      const checked = await inspectCopy({ paths: args, recoveryPoint: value.recoveryPoint })
      return checked.ok
        ? {
            ...value,
            recoveryPoint: { ...value.recoveryPoint, verified: true },
            facts: checked.facts
          }
        : checked
    },
    evaluateCompatibility: async (args) => {
      const latest = await inspectLive(args)
      if (!latest.ok || latest.inventoryHash !== args.inventoryHash) {
        return refuse('Live inventory changed or contains pending work.')
      }
      const snapshot = await inspectCopy(args)
      if (!snapshot.ok) {
        return snapshot
      }
      const buildId = args.target?.version
      if (!buildId || !args.target.verified || !args.verifiedCopy || !args.target.launchVerified) {
        return refuse('Unverified rollback build.')
      }
      const isPublic = args.target.kind === 'officialBaseline'
      const profiles = isPublic && snapshot.facts.profileIds.length > 0
      const profileAdmission = profiles ? profileCapability(args, snapshot) : null
      if (profiles && !profileAdmission) {
        return refuse('The original installer cannot verify this profile layout and snapshot.')
      }
      if (
        isPublic &&
        !profiles &&
        !snapshot.manifest.entries.some(
          (entry) => entry.root === 'userData' && entry.relativePath === 'orca-data.json'
        )
      ) {
        return refuse('Missing original state for the official build.')
      }
      if (
        snapshot.facts.schemaVersion === undefined ||
        latest.facts.schemaVersion === undefined ||
        !args.pairedFacts ||
        evidenceDigest(snapshot.facts) !== evidenceDigest(args.pairedFacts)
      ) {
        return refuse('The retained build has no matching data format or profile inventory.')
      }
      const target = {
        buildId,
        schemaVersions: [args.pairedFacts.schemaVersion],
        featureSet: args.pairedFacts.featureSet,
        noReplayGuarantee: args.target.launchVerified && latest.ok && snapshot.ok,
        ...(isPublic
          ? {
              publicCopyAdmission: {
                buildId,
                snapshotId: snapshot.manifest.id,
                inventoryHash: snapshot.manifest.inventoryHash
              }
            }
          : { suspensionSemantics: { kind: data.SENTINEL_PROTOCOL_V1, buildId } })
      }
      const decision = data.evaluateCompatibility({
        target,
        verifiedCopy: true,
        recoveryPoint: args.recoveryPoint,
        snapshot: snapshot.facts,
        latest: {
          ...latest.facts,
          inventoryHash: latest.inventoryHash,
          knownSchemaVersion: latest.facts.schemaVersion,
          noPendingReplay: latest.ok
        }
      })
      if (decision.verdict === 'require_confirmation') {
        const current = new Map(latest.inventory.map((e) => [entryKey(e), e]))
        for (const entry of snapshot.manifest.entries) {
          const live = current.get(entryKey(entry))
          current.delete(entryKey(entry))
          if (live?.sha256 !== entry.sha256) {
            decision.differences.push({
              path: entry.relativePath,
              kind: entry.kind,
              at: live?.mtimeMs ?? 0,
              delta: live ? 'changed' : 'missing'
            })
          }
        }
        for (const [key, entry] of current) {
          if (
            ['sqlite-wal', 'sqlite-shm', 'sqlite-journal'].includes(entry.kind) &&
            snapshot.manifest.entries.some(
              (e) =>
                e.kind === 'sqlite-primary' &&
                e.root === entry.root &&
                e.relativePath === entry.sqliteGroup
            )
          ) {
            current.delete(key)
          }
        }
        if (current.size) {
          return refuse('Latest data contains new files not covered by the recovery point.')
        }
        decision.differencesHash = data.differencesHash(decision.differences)
      }
      return {
        ok: true,
        ...decision,
        profileAdmission,
        target,
        newestRecordAt: latest.facts.newestRecordAt,
        expectedRestoredHash: data.inventoryHash(restoreTargets(snapshot.manifest))
      }
    },
    restoreWithConfirmation: async (args) => {
      const receipt = await readTransaction(
        fs,
        restoreTransactionPath(args.recoveryRoot, args.recoveryPoint.id)
      )
      if (receipt?.phase === 'committed') {
        return args.resuming === true
          ? verifyCommittedRestore({ ...args, fs, freeSpace })
          : refuse('Completed restore requires its original continuation.')
      }
      return data.restoreWithConfirmation({ ...args, fs, freeSpace })
    },
    verifyAfterRestart: async (args) => {
      if (
        !args.expectation ||
        !args.businessChecks?.length ||
        args.businessChecks.some((row) => row.name === 'live-business-state')
      ) {
        return refuse('Missing business checks.')
      }
      const verified = await data.verifyAfterRestart({ ...args, fs })
      const live = verified.checks?.filter((row) => row.name === 'live-business-state')
      return {
        ...verified,
        ok: verified.verdict === 'consistent' && live?.length === 1 && live[0].passed === true
      }
    },
    sealLatestData: async (args) => {
      const result = await data.sealLatestData({ ...args, fs, freeSpace })
      if (!result.ok) {
        return result
      }
      const problem = await data.verifySeal(fs, args.recoveryRoot, result.seal)
      return problem ? refuse(problem) : { ...result, verified: true }
    },
    evaluatePublicRestore: async (args) => {
      const decision = await data.evaluatePublicRestore({ ...args, fs })
      return { ok: true, ...decision }
    }
  }
}

function terminalIntentMismatch(args, before) {
  return (
    before.intentDigest !== args.intentDigest ||
    args.state?.step !== 'done' ||
    args.state.result !== 'succeeded' ||
    args.state.operationId !== args.operationId ||
    args.state.suspension?.token !== args.token ||
    evidenceDigest(args.state.intent) !== before.intentDigest
  )
}

function createReleaseOperations(fs, finalCheck) {
  return {
    issueVerifiedRelease: async (args) => {
      const journal = await readPersistedIntent(args.recoveryRoot, fs)
      const intent = journal?.intent
      if (
        !intent?.expectation ||
        intent.operationId !== args.operationId ||
        (intent.target?.version ?? journal.installVersion) !== args.expectedBuildId
      ) {
        return refuse('No matching release checkpoint.')
      }
      const bound = await verifyRecoveryWrite({ ...args, fs, intentDigest: evidenceDigest(intent) })
      if (!bound.ok) {
        return bound
      }
      const check = () => finalCheck({ ...args, intentDigest: evidenceDigest(intent) })
      if (!(await check())) {
        return refuse('Live data changed before issuance.')
      }
      return data.issueVerifiedRelease({ ...args, fs, finalCheck: check })
    },
    acceptedStartup: async ({ paths, state }) => {
      const op = await read(fs, operationPath(paths.recoveryRoot))
      if (
        !op ||
        op.phase !== 'completed' ||
        op.terminalDigest !== evidenceDigest(state) ||
        op.intentDigest !== evidenceDigest(state.intent) ||
        op.operationId !== state.operationId ||
        !(await startupAlreadyAccepted(fs, paths.recoveryRoot, op))
      ) {
        return refuse('Missing verified startup.')
      }
      return { ok: true }
    },
    inspectTerminal: async ({ state, operation, paths }) => {
      if (
        operation.terminalDigest !== evidenceDigest(state) ||
        state.intent?.operationId !== operation.operationId ||
        state.intent?.target?.version !== operation.expectedBuildId ||
        !operation.terminalInventory ||
        operation.token !== state.suspension?.token ||
        !(await bound(fs, {
          ...paths,
          token: operation.token,
          operationId: operation.operationId,
          expectedBuildId: operation.expectedBuildId
        })) ||
        evidenceDigest(await read(fs, join(paths.recoveryRoot, data.SUSPENSION_RELEASE_FILE))) !==
          operation.releaseDigest ||
        evidenceDigest(await read(fs, join(paths.recoveryRoot, 'orcab-no-pending-replay.json'))) !==
          operation.evidenceDigest
      ) {
        return refuse('Unverified terminal binding.')
      }
      if (state.publicHandoff === 'verified-offline-v1') {
        const intent = state.intent
        return state.targetId === 'official' &&
          intent.targetId === state.targetId &&
          state.target?.verified === true &&
          state.target.kind === 'officialBaseline' &&
          evidenceDigest(intent.target) === evidenceDigest(state.target) &&
          state.recoveryPoint?.verified === true &&
          evidenceDigest(intent.recoveryPoint) === evidenceDigest(state.recoveryPoint) &&
          intent.expectation?.selection === intent.selection &&
          state.attempts?.switch === 1 &&
          state.result === 'succeeded'
          ? { ok: true }
          : refuse('Invalid offline handoff.')
      }
      if (await startupAlreadyAccepted(fs, paths.recoveryRoot, operation)) {
        return { ok: true }
      }
      const actual = await data.collectInventory(paths, fs)
      return actual.ok && actual.preflight.inventoryHash === operation.terminalInventory
        ? { ok: true }
        : refuse('Unconfirmed terminal inventory.')
    },
    confirmTerminal: async (args) => {
      const before = await bound(fs, args)
      const journalFile = join(args.recoveryRoot, 'recovery-state.json')
      const official = args.state?.targetId === 'official'
      const committed = official
        ? { ...args.state, publicHandoff: 'verified-offline-v1' }
        : args.state
      const pending = official ? { ...args.state, result: 'in-progress' } : args.state
      if (
        before?.phase !== 'completed' ||
        before.issuance?.terminalRequired !== true ||
        (before.terminalDigest !== undefined &&
          (!official || before.terminalDigest !== evidenceDigest(committed))) ||
        terminalIntentMismatch(args, before) ||
        !(await finalCheck(args)) ||
        !(await data.verifyIssuedRelease({ ...args, fs })).ok ||
        evidenceDigest(await read(fs, journalFile)) !== evidenceDigest(pending) ||
        evidenceDigest(await bound(fs, args)) !== evidenceDigest(before)
      ) {
        return refuse('Recovery changed while publishing its terminal state.')
      }
      const actual = await data.collectInventory(args, fs)
      if (!actual.ok || !(await args.checkWriters())) {
        return refuse('Unstable terminal inventory.')
      }
      const candidate = {
        ...before,
        terminalDigest: evidenceDigest(committed),
        terminalInventory: actual.preflight.inventoryHash
      }
      const path = operationPath(args.recoveryRoot)
      let published = false
      try {
        if (before.terminalDigest === undefined) {
          await fs.replace(path, encode(candidate))
        }
        if (official) {
          // The public build cannot acknowledge an Orcab handoff. Commit the journal under the live maintenance owner.
          if (
            evidenceDigest(await read(fs, path)) !== evidenceDigest(candidate) ||
            evidenceDigest(await read(fs, journalFile)) !== evidenceDigest(pending) ||
            !(await data.verifyIssuedRelease({ ...args, fs })).ok ||
            !(await finalCheck(args))
          ) {
            return refuse('Public handoff changed before commitment.')
          }
          await args.publishOfficial(committed)
        }
        const confirmed = await verifyStartupDisposition({ ...args, fs })
        const valid = confirmed.disposition === 'completed' && (await finalCheck(args))
        const live = valid ? await data.collectInventory(args, fs) : null
        published =
          !!live?.ok &&
          live.preflight.inventoryHash === candidate.terminalInventory &&
          evidenceDigest(await read(fs, path)) === evidenceDigest(candidate) &&
          evidenceDigest(await read(fs, journalFile)) === candidate.terminalDigest &&
          (await args.checkWriters())
        return published ? { ok: true } : refuse('Unconfirmed recovery journal.')
      } finally {
        if (
          !published &&
          evidenceDigest(await read(fs, path)) === evidenceDigest(candidate) &&
          !(await startupAlreadyAccepted(fs, args.recoveryRoot, candidate))
        ) {
          const prior = { ...before }
          delete prior.terminalDigest
          delete prior.terminalInventory
          await fs.replace(path, encode(prior))
        }
      }
    },
    verifyIssuedRelease: async (args) => {
      const issued = await data.verifyIssuedRelease({ ...args, fs })
      if (!issued.ok) {
        return issued
      }
      if (args.intentDigest && !(await finalCheck(args))) {
        return refuse('Live data changed at the release boundary.')
      }
      return issued
    }
  }
}
