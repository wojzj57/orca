import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENTRY_POINTS, createDataAdapterRuntime } from './data-adapter-runtime.mjs'

const PATHS = {
  recoveryRoot: 'C:\\temp\\recovery',
  userDataPath: 'C:\\temp\\userData',
  orcaHome: 'C:\\temp\\.orca'
}

function factoryModule(overrides = {}) {
  const calls = []
  const module = Object.fromEntries(
    ENTRY_POINTS.map((name) => [
      name,
      async (args) => {
        calls.push({ name, args })
        return { ok: true, verdict: 'consistent' }
      }
    ])
  )
  return {
    calls,
    createOrcabDataAdapter: async () => ({
      ...module,
      fs: { readFile: async () => Buffer.from('') },
      freeSpace: { availableBytes: async () => 1 << 30 },
      ...overrides
    })
  }
}

describe('packaged data adapter runtime', () => {
  it('loads the exact offline module through the factory and marks production ready', async () => {
    const entryRoot = resolve(tmpdir(), 'orcab-test-entry')
    const loaded = []
    const impl = factoryModule()
    const runtime = await createDataAdapterRuntime({
      entryRoot,
      load: async (path) => {
        loaded.push(path)
        return impl
      },
      fs: {},
      freeSpace: {},
      clock: {}
    })
    expect(runtime.ok).toBe(true)
    expect(runtime.productionReady).toBe(true)
    expect(loaded).toEqual([join(entryRoot, 'src', 'main', 'orcab-recovery', 'data', 'index')])
    expect(ENTRY_POINTS.every((name) => typeof runtime[name] === 'function')).toBe(true)
  })

  it('refuses a missing module, a missing factory or a missing entry point', async () => {
    expect((await createDataAdapterRuntime({})).ok).toBe(false)
    expect(
      (
        await createDataAdapterRuntime({
          entryRoot: 'C:\\temp',
          load: async () => {
            throw new Error('ENOENT')
          }
        })
      ).ok
    ).toBe(false)
    expect(
      (
        await createDataAdapterRuntime({
          entryRoot: 'C:\\temp',
          load: async () => ({ default: {} })
        })
      ).ok
    ).toBe(false)
    const runtime = await createDataAdapterRuntime({
      entryRoot: 'C:\\temp',
      load: async () => ({
        createOrcabDataAdapter: async () => ({ precheckAndSuspend: async () => ({ ok: true }) })
      })
    })
    expect(runtime.ok).toBe(false)
    expect(runtime.ok).toBe(false)
  })

  it('normalizes every ok:false, thrown, permission-denied and unknown result as a refusal', async () => {
    const results = [
      { ok: false, reason: 'not_quiescent', detail: 'writer active' },
      { ok: false, reason: 'restart_permission_required', detail: 'permission denied' },
      undefined,
      'unknown'
    ]
    for (const result of results) {
      const impl = factoryModule({
        precheckAndSuspend: async () => {
          if (result === 'unknown') {
            throw new Error('native helper failed')
          }
          return result
        }
      })
      const runtime = await createDataAdapterRuntime({
        entryRoot: 'C:\\temp',
        load: async () => impl
      })
      expect(runtime.ok).toBe(true)
      const value = await runtime.precheckAndSuspend({ operationId: 'op', paths: PATHS })
      expect(value).toMatchObject({ ok: false, reason: 'adapter-failed' })
      expect(value.detail).toContain('precheckAndSuspend')
    }
  })

  it('passes explicit paths, suspension scope and the five entry-point arguments through', async () => {
    const impl = factoryModule()
    const runtime = await createDataAdapterRuntime({
      entryRoot: 'C:\\temp',
      load: async () => impl,
      fs: { tag: 'fs' },
      freeSpace: { tag: 'space' },
      clock: { tag: 'clock' },
      suspensionSemantics: { buildId: 'fork-b', kind: 'sentinel-v1' },
      targetBuild: { buildId: 'official', noReplayGuarantee: true },
      latestState: { inventoryHash: 'h' },
      snapshot: { profileIds: [] },
      businessChecks: [{ name: 'profile', passed: true }]
    })
    await runtime.precheckAndSuspend({
      operationId: 'op',
      paths: PATHS,
      suspensionScope: 'supported-version',
      ownershipResolved: true,
      writersStopped: true
    })
    expect(impl.calls[0].args).toMatchObject({
      ...PATHS,
      ownershipResolved: true,
      writersStopped: true,
      suspensionSemantics: { buildId: 'fork-b', kind: 'sentinel-v1' }
    })
    await runtime.createAndVerifyRecoveryPoint({
      paths: PATHS,
      operationId: 'op',
      resumeFromId: 'rp-1',
      suspensionToken: 's'
    })
    expect(impl.calls[1].args).toMatchObject({
      ...PATHS,
      recoveryPointId: 'rp-1',
      suspensionToken: 's'
    })
    await runtime.evaluateCompatibility({ paths: PATHS, recoveryPointId: 'rp-1' })
    expect(impl.calls[2].args.target).toMatchObject({ buildId: 'official' })
    await runtime.verifyAfterRestart({ paths: PATHS, recoveryPointId: 'rp-1' })
    expect(impl.calls[3].args.businessChecks).toEqual([{ name: 'profile', passed: true }])
  })
})
