import { describe, expect, it } from 'vitest'
import { createRestrictedOperations, normalizeRecoveryOutcome } from './recovery-ui-host.mjs'
import { createRecoveryHost } from './recovery-entry.mjs'

const PATHS = {
  recoveryRoot: 'C:\\temp\\recovery',
  userDataPath: 'C:\\temp\\userData',
  orcaHome: 'C:\\temp\\.orca',
  installDir: 'C:\\temp\\install'
}

describe('D3 production UI host confirmation binding', () => {
  it('keeps a confirmation-required state with a bound operationId', () => {
    const confirmation = {
      required: true,
      snapshotId: 'rp-1',
      targetId: 'official',
      targetVersion: '1.4.319',
      differencesHash: 'dh',
      sealId: 'seal-1',
      differences: [],
      newestRecordAt: 1,
      reason: null
    }
    const outcome = {
      ok: false,
      code: 'confirmation-required',
      confirmation,
      state: {
        step: 'confirmation',
        operationId: 'op-1',
        targetId: 'official',
        result: 'in-progress'
      }
    }
    const normalized = normalizeRecoveryOutcome(outcome)
    expect(normalized.state.operationId).toBe('op-1')
    expect(normalized.state.confirmation).toEqual(confirmation)
    expect(normalized.code).toBe('confirmation-required')
  })

  it('refuses when operationId is absent or bound to another target', () => {
    const confirmation = { required: true, targetId: 'official', differencesHash: 'dh' }
    for (const state of [
      null,
      { operationId: 'op-1', targetId: 'previousFork' },
      { targetId: 'official' }
    ]) {
      const result = normalizeRecoveryOutcome({
        ok: false,
        code: 'confirmation-required',
        confirmation,
        state
      })
      expect(result.code).toBe('incomplete-inventory')
      expect(result.confirmation).toBeNull()
      expect(result.details.join(' ')).toContain('operationId')
    }
  })

  it('never claims success for a hard refusal or an ok:true carrying a refusal code', () => {
    const refused = normalizeRecoveryOutcome({
      ok: false,
      code: 'package-untrusted',
      details: ['bad package'],
      hard: true
    })
    expect(refused.ok).toBe(false)
    const inconsistent = normalizeRecoveryOutcome({
      ok: true,
      code: 'switch-failed',
      state: { operationId: 'op-1' }
    })
    expect(inconsistent.ok).toBe(true)
    expect(inconsistent.code).toBe('switch-failed')
  })

  it('exposes only snapshot/run/cancel and forwards the production entry modes', async () => {
    const host = createRecoveryHost({
      registry: { readError: 'synthetic host unavailable' },
      packages: { entries: [] },
      quiescence: { ok: false, reason: 'no writer evidence' },
      firstLaunch: { ok: false, reason: 'no first-launch evidence' },
      space: { ok: true, freeBytes: 1 << 30, requiredBytes: 1 }
    })
    const store = { load: async () => null, save: async () => null, clear: async () => {} }
    const operations = createRestrictedOperations({ host, paths: PATHS, adapter: null, store })
    expect(Object.keys(operations).sort()).toEqual(['cancel', 'run', 'snapshot'])
    const snapshot = await operations.snapshot()
    expect(snapshot.problems.length).toBeGreaterThan(0)
    expect(snapshot.targets).toEqual([])
    const run = await operations.run({ targetId: 'official' })
    expect(run.ok).toBe(false)
    const cancel = await operations.cancel()
    expect(cancel.ok).toBe(false)
  })
})
