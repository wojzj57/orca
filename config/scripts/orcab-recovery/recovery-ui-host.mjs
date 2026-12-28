import {
  cancellationCheck,
  hasPausedRefusal,
  visibleOutcome,
  visibleStatus
} from './pending-cancellation.mjs'
import { historyNotice, matchesPendingHistory } from './recovery-history.mjs'
import { inspectRollbackSource } from './recovery-switch-gate.mjs'
import { collectRegistrationProblems } from './windows-install-registry.mjs'
import { randomUUID } from 'node:crypto'
import { evidenceDigest } from './recovery-evidence.mjs'
import { nextOfficialProblem } from './next-recovery.mjs'
// Integration host for the handed-off UI: restricted operations, confirmation builder and the
// delivered native Windows dialog host. Silent modes never open a dialog; no production bypass.

import { runRecoveryUI } from './ui/index.ts'
import { createWindowsRecoveryDialog } from './ui/windows-dialog.ts'
import { buildConfirmation, resolveRecoveryPaths } from './recovery-engine.mjs'

/**
 * D3: make the backend's confirmation-required state always carry a trustworthy operationId
 * bound to this transaction. Never invent one from UI text; a stale or absent state refuses.
 */
export function normalizeRecoveryOutcome(outcome, { status = null } = {}) {
  if (!outcome || typeof outcome !== 'object') {
    return { ok: false, code: 'incomplete-inventory', details: ['后端没有返回结果。'], state: null }
  }
  const state = outcome.state ?? status
  const operationId = state?.operationId ?? null
  if (outcome.code === 'confirmation-required' && outcome.confirmation) {
    const bound = state?.targetId === outcome.confirmation.targetId
    if (!operationId || !bound) {
      return {
        ...outcome,
        ok: false,
        code: 'incomplete-inventory',
        details: ['后端状态缺少与本次操作绑定的 operationId；请重新核验后再确认。'],
        state: null,
        confirmation: null
      }
    }
    return {
      ...outcome,
      state: {
        ...state,
        operationId,
        targetId: outcome.confirmation.targetId,
        confirmation: outcome.confirmation
      }
    }
  }
  return { ...outcome, state }
}

async function inspectRecoveryTargets({
  host,
  paths,
  state,
  inventory,
  resumable,
  problems,
  ownerConflict,
  ownership,
  nextProblem
}) {
  const targets = []
  for (const pkg of inventory.ok ? inventory.packages : []) {
    if (!resumable && inventory.installedTarget && pkg.kind === 'verifiedFork') {
      continue
    }
    const targetId = pkg.kind === 'officialBaseline' ? 'official' : 'previousFork'
    const quiescence = await host.collectQuiescence({
      paths,
      targetId,
      packages: inventory.packages
    })
    const launch = await host.verifyTargetFirstLaunch({
      paths,
      targetId,
      packages: inventory.packages,
      quiescence
    })
    const failures = [...problems]
    if (state?.step === 'archiving' && (state.conflict || state.targetId !== targetId)) {
      failures.push(historyNotice(state))
    } else if (
      state?.step === 'archiving' &&
      !ownerConflict &&
      !(await matchesPendingHistory(
        resolveRecoveryPaths(paths).paths,
        state,
        ownership.source,
        pkg,
        quiescence.inventoryHash
      ))
    ) {
      failures.push(
        '设置、资料或安装信息与暂停时的归档计划不符。请保留两份记录，核对原有设置后重试。'
      )
    }
    if (state?.result === 'succeeded' && state.targetId === 'official') {
      failures.push('Already restored the original public version.')
    }
    if (state?.unconfirmedTerminal) {
      failures.push('Restore the original verified data before continuing.')
    }
    if (!launch.ok) {
      failures.push(launch.reason)
    }
    if (targetId === 'official' && nextProblem) {
      failures.push(nextProblem)
    }
    const resumeTarget =
      resumable && state.targetId === targetId && pkg.sha256 === state.target?.sha256
    if (resumable && !resumeTarget) {
      continue
    }
    targets.push({
      id: pkg.kind === 'officialBaseline' ? 'official' : 'previousFork',
      kind: pkg.kind,
      version: pkg.version,
      displayName: pkg.kind === 'officialBaseline' ? 'Orca' : 'Orcab',
      capturedAt: pkg.capturedAt,
      signature: pkg.signature,
      sha256: pkg.sha256,
      verified: pkg.verified === true,
      unavailableReason:
        (!resumeTarget || state?.unconfirmedTerminal || ownerConflict) && failures.length > 0
          ? failures.join('; ')
          : null,
      dataImpact:
        historyNotice(state) ??
        (resumeTarget
          ? '继续核验已确认的恢复事务，保留原封存件'
          : state?.compatibility?.differences?.length
            ? '最新数据与旧快照存在差异，需封存并明确确认'
            : null)
    })
  }
  return targets
}

async function inspectRecoveryOptions({ host, paths, adapter, store }) {
  const registrations = await host.inspectRegistrations({ paths })
  const state = await store.load()
  if (hasPausedRefusal(state)) {
    const { problem, digest } = await cancellationCheck(state, paths, host, registrations)
    const pendingCancellation = {
      targetId: state.targetId,
      version: state.target?.version,
      canCancel: !!digest && !problem
    }
    const snapshot = {
      targets: [],
      status: visibleStatus(state),
      pendingCancellation,
      problems: problem ? [problem] : []
    }
    return {
      snapshot,
      revision: evidenceDigest({
        state,
        digest,
        registrations: registrations.registrations,
        pendingCancellation
      }),
      owner: {
        operationId: state.operationId,
        session: state.session,
        token: state.suspension.token,
        pendingDigest: digest
      }
    }
  }
  const resumable =
    state?.result === 'in-progress' &&
    (state.step === 'suspend' ||
      state.step === 'confirmation' ||
      (['restoring', 'prepared', 'restartcheck'].includes(state.step) &&
        state.intent?.expectation)) &&
    state.suspension?.token
  let inventory = await host.verifyPackages({
    paths,
    targetId: resumable ? state.targetId : 'official'
  })
  if (!inventory.ok && !resumable) {
    inventory = await host.verifyPackages({ paths, targetId: 'previousFork' })
  }
  const owner = resumable
    ? { session: state.session, operationId: state.operationId, token: state.suspension.token }
    : {}
  const nextProblem = await nextOfficialProblem(state, paths, adapter, host)
  const gates = {
    registrations,
    packages: inventory,
    quiescence: await host.collectQuiescence({ paths }),
    space: await host.checkSpace({ paths })
  }
  const problems = Object.entries(gates)
    .filter(([, gate]) => gate?.ok !== true)
    .map(([name, gate]) => `${name}: ${gate?.reason ?? 'not verified'}`)
  const registration = {
    ...registrations,
    installDir: registrations.installDir ?? paths.installDir
  }
  const ownership = inspectRollbackSource(registration)
  const installed =
    resumable &&
    state.attempts?.switch === 1 &&
    ownership.source?.appId === state.target?.product &&
    ownership.source?.displayVersion === state.target?.version &&
    ownership.source?.hive === 'HKCU' &&
    !collectRegistrationProblems(registration).length
  const ownerConflict = !registrations.ok || (!installed && ownership.problems.length > 0)
  if (ownerConflict) {
    problems.push('无法确认唯一安装归属。请核对当前用户的 Orca 和 Orcab 安装登记后重试。')
  }
  const targets = await inspectRecoveryTargets({
    host,
    paths,
    state,
    inventory,
    resumable,
    problems,
    ownerConflict,
    ownership,
    nextProblem
  })
  const snapshot = { targets, status: visibleStatus(state), problems }
  const revision = evidenceDigest({
    snapshot,
    state,
    registrations: registrations.registrations,
    installDir: registrations.installDir,
    packages: inventory.packages,
    installation: inventory.installation,
    current: gates.quiescence.inventoryHash
  })
  return { snapshot, revision, owner }
}

/** The UI may only call these three operations; no paths, argv, commands or adapters are exposed. */
export function createRestrictedOperations({ host, paths, adapter, store }) {
  let binding = {}
  let grant = null
  const inspect = () => inspectRecoveryOptions({ host, paths, adapter, store })
  const invalid = () => ({
    ok: false,
    code: 'registration-unsafe',
    hard: true,
    details: ['选择已过期或现场信息已变化。请重新打开恢复工具，核对安装和资料后再选择。']
  })
  const consumePreview = async (selectionId) => {
    const selected = grant
    const age = Date.now() - selected?.issuedAt
    if (
      !selected ||
      selected.selectionId !== selectionId ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > 600000
    ) {
      return null
    }
    grant = null
    const checked = await inspect()
    return !grant && checked.revision === selected.revision ? checked : null
  }
  return {
    snapshot: async () => {
      grant = null
      binding = {}
      const { snapshot, revision } = await inspect()
      const selectionId = randomUUID()
      grant = { selectionId, revision, issuedAt: Date.now() }
      return { ...snapshot, selectionId }
    },
    run: async ({ targetId, confirmation, selectionId }) => {
      let owner
      if (!confirmation) {
        const checked = await consumePreview(selectionId)
        if (
          !checked ||
          !checked.snapshot.targets.some(
            (t) => t.id === targetId && t.verified && !t.unavailableReason
          )
        ) {
          return invalid()
        }
        owner = checked.owner
      } else {
        if (!binding.operationId || binding.targetId !== targetId || selectionId) {
          return invalid()
        }
        owner = binding
        binding = {}
      }
      const { runRecoveryEntry } = await import('./recovery-entry.mjs')
      const outcome = await runRecoveryEntry({
        ...owner,
        mode: 'run',
        targetId,
        paths,
        host,
        dataAdapter: adapter,
        store,
        confirmation
      })
      if (outcome.state?.step === 'done') {
        binding = {}
      } else if (outcome.code === 'confirmation-required' && outcome.state?.suspension) {
        binding = {
          targetId,
          session: outcome.state.session,
          operationId: outcome.state.operationId,
          token: outcome.state.suspension.token
        }
      }
      return visibleOutcome(normalizeRecoveryOutcome(outcome))
    },
    cancel: async (request) => {
      let owner = binding
      if (request) {
        const checked = await consumePreview(request.selectionId)
        if (!checked?.snapshot.pendingCancellation?.canCancel) {
          return invalid()
        }
        owner = checked.owner
      }
      grant = null
      binding = {}
      if (!owner.operationId) {
        return invalid()
      }
      const { runRecoveryEntry } = await import('./recovery-entry.mjs')
      return visibleOutcome(
        await runRecoveryEntry({
          mode: 'cancel',
          ...owner,
          paths,
          host,
          dataAdapter: adapter,
          store
        })
      )
    }
  }
}

export async function runRecoveryUIHost({ host, paths, adapter, store, dialog }) {
  return runRecoveryUI({
    operations: createRestrictedOperations({ host, paths, adapter, store }),
    dialog: dialog ?? createWindowsRecoveryDialog(),
    buildConfirmation: (input) => buildConfirmation(input)
  })
}

export { runRecoveryUI, createWindowsRecoveryDialog }
