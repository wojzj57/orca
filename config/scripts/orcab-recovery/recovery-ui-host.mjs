// Integration host for the handed-off UI: restricted operations, confirmation builder and the
// delivered native Windows dialog host. Silent modes never open a dialog; no production bypass.

import { runRecoveryUI } from './ui/index.ts'
import { createWindowsRecoveryDialog } from './ui/windows-dialog.ts'
import { buildConfirmation } from './recovery-engine.mjs'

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

/** The UI may only call these three operations; no paths, argv, commands or adapters are exposed. */
export function createRestrictedOperations({ host, paths, adapter, store }) {
  return {
    snapshot: async () => {
      const inventory = await host.verifyPackages({ paths, targetId: 'official' })
      const state = await store.load()
      const gates = {
        registrations: await host.inspectRegistrations({ paths }),
        packages: inventory,
        quiescence: await host.collectQuiescence({ paths }),
        firstLaunch: await host.verifyTargetFirstLaunch({ paths, targetId: 'official' }),
        space: await host.checkSpace({ paths })
      }
      const problems = Object.entries(gates)
        .filter(([, gate]) => gate?.ok !== true)
        .map(([name, gate]) => `${name}: ${gate?.reason ?? 'not verified'}`)
      const targets = (inventory.ok ? inventory.packages : []).map((pkg) => ({
        id: pkg.kind === 'officialBaseline' ? 'official' : 'previousFork',
        kind: pkg.kind,
        version: pkg.version,
        displayName: pkg.kind === 'officialBaseline' ? 'Orca' : 'Orcab',
        capturedAt: pkg.capturedAt,
        signature: pkg.signature,
        sha256: pkg.sha256,
        verified: pkg.verified === true,
        unavailableReason: problems.length > 0 ? problems.join('; ') : null,
        dataImpact: state?.compatibility?.differences?.length
          ? '最新数据与旧快照存在差异，需封存并明确确认'
          : null
      }))
      return { targets, status: state, problems }
    },
    run: async ({ targetId, confirmation }) => {
      const { runRecoveryEntry } = await import('./recovery-entry.mjs')
      const outcome = await runRecoveryEntry({
        mode: 'run',
        targetId,
        paths,
        host,
        dataAdapter: adapter,
        store,
        confirmation
      })
      return normalizeRecoveryOutcome(outcome)
    },
    cancel: async () => {
      const { runRecoveryEntry } = await import('./recovery-entry.mjs')
      return runRecoveryEntry({ mode: 'cancel', paths, host, dataAdapter: adapter, store })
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
