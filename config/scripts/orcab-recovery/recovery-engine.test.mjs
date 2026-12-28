import { createUpdateManifestReleaseInfo } from '../release/publication/update-manifest-release-info.cjs'
import { FORK_APP_ID, OFFICIAL_APP_ID, classifyRegistration } from './windows-install-registry.mjs'
import { sha256Of } from './offline-package.mjs'
import {
  assertResumableState,
  buildConfirmation,
  initialState,
  resumeInput,
  runRecoveryTransaction
} from './recovery-engine.mjs'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const NOW = '2026-12-23T10:00:00.000Z'
const INSTALL_DIR = 'C:\\Users\\tester\\AppData\\Local\\Programs\\Orca'
const PATHS = {
  recoveryRoot: 'C:\\Users\\tester\\AppData\\Local\\OrcabRecovery',
  userDataPath: 'C:\\Users\\tester\\AppData\\Roaming\\Orca',
  orcaHome: 'C:\\Users\\tester\\.orca',
  installDir: INSTALL_DIR
}
const POINT = {
  id: 'rp-1',
  manifestPath: 'C:\\Users\\tester\\AppData\\Local\\OrcabRecovery\\snapshots\\rp-1\\manifest.json',
  verified: true
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function packageEntry(kind) {
  const official = kind === 'officialBaseline'
  const version = official ? '1.4.319' : '1.4.319-b1'
  const bytes = Buffer.from(official ? 'official-installer' : 'fork-installer')
  const sha = sha256Of(bytes)
  return {
    kind,
    product: official ? OFFICIAL_APP_ID : FORK_APP_ID,
    installerName: 'orca-windows-setup.exe',
    version,
    arch: 'win32-x64',
    tag: `v${version}`,
    source: `https://github.com/${official ? 'stablyai/orca' : 'wojzj57/orca'}/releases/download/v${version}/orca-windows-setup.exe`,
    origin: 'https://github.com',
    repository: official ? 'stablyai/orca' : 'wojzj57/orca',
    sha256: sha,
    bytes: bytes.length,
    capturedAt: NOW,
    signature: official ? 'signed' : 'unsigned',
    publisher: official ? 'Lovecast Inc. d/b/a Stably AI' : undefined,
    manifestSha512: official ? 'sha512-evidence' : undefined,
    manifestSize: official ? bytes.length : undefined,
    manifestDaemonProtocolVersion: official
      ? createUpdateManifestReleaseInfo().vendor.daemonProtocolVersion
      : undefined,
    apiDigest: official ? `sha256:${sha}` : undefined,
    peCompanyName: official ? 'stablyai' : undefined,
    peProductName: official ? 'Orca' : undefined,
    peFileVersion: official ? version : undefined,
    peProductVersion: official ? version : undefined,
    authenticodePublisher: official ? 'SignPath Foundation' : undefined,
    signatureValid: official ? true : undefined,
    verified: true
  }
}

function registrations(overrides = {}) {
  const entries = []
  for (const hive of ['HKCU', 'HKLM']) {
    for (const appId of [OFFICIAL_APP_ID, FORK_APP_ID]) {
      entries.push(
        classifyRegistration({
          hive,
          appId,
          ...overrides[`${hive}|${appId}`]
        })
      )
    }
  }
  return entries
}

function forkRegistered() {
  const result = registrations()
  const index = result.findIndex((entry) => entry.hive === 'HKCU' && entry.appId === FORK_APP_ID)
  result[index] = classifyRegistration({
    hive: 'HKCU',
    appId: FORK_APP_ID,
    displayName: 'Orcab',
    displayVersion: '1.4.319-b2',
    installLocation: INSTALL_DIR,
    uninstallString: `"${INSTALL_DIR}\\Uninstall Orca.exe"`
  })
  return result
}

function quiescence(overrides = {}) {
  return {
    ok: true,
    processesStopped: { ok: true, checkedAt: NOW },
    writersStopped: { ok: true, checkedAt: NOW },
    botsAndConnectorsStopped: { ok: true, checkedAt: NOW },
    suspensionAppliesToTarget: false,
    replayFreeEvidence: true,
    replayFree: { ok: true, snapshotId: 'rp-1', checkedAt: NOW },
    ...overrides
  }
}

function launch(overrides = {}) {
  return {
    ok: true,
    verifiedOffline: true,
    willNotReplayTasks: true,
    willNotReplayRemoteSideEffects: true,
    ...overrides
  }
}

function space(overrides = {}) {
  return { ok: true, freeBytes: 10_000_000, requiredBytes: 1_000_000, ...overrides }
}

function adapter(overrides = {}, calls = []) {
  return {
    productionReady: true,
    precheckAndSuspend: async (args) => {
      calls.push({ name: 'precheckAndSuspend', args })
      return {
        ok: true,
        suspension: {
          token: 'susp-1',
          buildId: null,
          scopesDeclaredSupport: false,
          provesWritersStopped: false
        },
        layoutOwnership: { resolved: true, roots: ['userData', 'orcaHome'] },
        preflight: { inventoryHash: 'hash-1', totalBytes: 1000 }
      }
    },
    createAndVerifyRecoveryPoint: async (args) => {
      calls.push({ name: 'createAndVerifyRecoveryPoint', args })
      return { ok: true, recoveryPoint: POINT }
    },
    evaluateCompatibility: async (args) => {
      calls.push({ name: 'evaluateCompatibility', args })
      return {
        ok: true,
        verdict: 'reuse_latest',
        differences: [],
        differencesHash: sha256([]),
        reason: null
      }
    },
    restoreWithConfirmation: async (args) => {
      calls.push({ name: 'restoreWithConfirmation', args })
      return { ok: true, sealed: { id: 'seal-1', manifestPath: 'seal.json' } }
    },
    evaluatePublicRestore: async (args) => {
      calls.push({ name: 'evaluatePublicRestore', args })
      return {
        ok: true,
        verdict: 'admit',
        reason: 'offline public restore',
        facts: {},
        recovery: []
      }
    },
    verifyAfterRestart: async (args) => {
      calls.push({ name: 'verifyAfterRestart', args })
      return {
        ok: true,
        verdict: 'consistent',
        checks: [{ name: 'profile', passed: true, detail: 'ok' }]
      }
    },
    ...overrides
  }
}

function host(overrides = {}) {
  let switches = 0
  const base = {
    inspectRegistrations: async () => ({
      ok: true,
      registrations: forkRegistered(),
      installDir: INSTALL_DIR,
      runningIdentity: {},
      checkedAt: NOW
    }),
    verifyPackages: async () => ({
      ok: true,
      packages: [packageEntry('officialBaseline'), packageEntry('verifiedFork')],
      checkedAt: NOW
    }),
    collectQuiescence: async () => quiescence(),
    verifyTargetFirstLaunch: async () => launch(),
    checkSpace: async () => space(),
    sealLatestData: async () => ({
      ok: true,
      verified: true,
      seal: { id: 'seal-1', inventoryHash: 'hash-1' },
      newestRecordAt: 1
    }),
    applySwitch: async () => {
      switches += 1
      return { ok: true }
    }
  }
  return { host: { ...base, ...overrides }, switches: () => switches }
}

function state(targetId = 'official') {
  return initialState({ operationId: 'op-1', targetId, createdAt: NOW, paths: PATHS })
}

function run(overrides = {}) {
  const calls = []
  const dataAdapter = Object.hasOwn(overrides, 'dataAdapter')
    ? overrides.dataAdapter
    : adapter({}, calls)
  const built = host(overrides.host)
  return {
    calls,
    dataAdapter,
    host: built.host,
    switches: built.switches,
    result: () =>
      runRecoveryTransaction({
        state: overrides.state ?? state(),
        adapter: dataAdapter,
        host: built.host,
        input: overrides.input ?? { businessChecks: [{ name: 'synthetic', passed: true }] },
        now: () => NOW
      })
  }
}

describe('recovery transaction: safe success', () => {
  it('runs every gate, one switch, and post-start business verification', async () => {
    const ctx = run()
    const result = await ctx.result()
    expect(result.outcome.ok).toBe(true)
    expect(result.state.result).toBe('succeeded')
    expect(result.actions.map((action) => action.kind)).toEqual([
      'registercheck',
      'packageverify',
      'suspend',
      'recoveryPoint',
      'compatibility',
      'evaluatePublicRestore',
      'switch'
    ])
    expect(ctx.switches()).toBe(1)
    expect(ctx.calls.map((call) => call.name)).toEqual([
      'precheckAndSuspend',
      'createAndVerifyRecoveryPoint',
      'evaluateCompatibility',
      'evaluatePublicRestore',
      'evaluatePublicRestore',
      'verifyAfterRestart'
    ])
    expect(ctx.calls[0].args.suspensionScope).toBe('replay-free-copy')
    expect(ctx.calls[1].args.resumeFromId).toBeNull()
    expect(assertResumableState(result.state)).toEqual([])
    const repeated = await runRecoveryTransaction({
      state: result.state,
      adapter: ctx.dataAdapter,
      host: ctx.host
    })
    expect(repeated.outcome.ok).toBe(false)
    expect(ctx.switches()).toBe(1)
  })

  it('reuses verified latest data on reuse_latest without touching the old snapshot', async () => {
    const ctx = run({
      dataAdapter: adapter({
        evaluateCompatibility: async () => ({
          ok: true,
          verdict: 'reuse_latest',
          differences: [{ path: 'x', kind: 'note', at: 1, delta: 'new' }],
          differencesHash: 'dh',
          reason: null
        })
      })
    })
    const result = await ctx.result()
    expect(result.outcome.ok).toBe(true)
    expect(ctx.calls.some((call) => call.name === 'restoreWithConfirmation')).toBe(false)
  })

  it('requires a bound confirmation for require_confirmation, then seals, restores and re-verifies', async () => {
    const differences = [{ path: 'x', kind: 'note', at: 1, delta: 'only in latest' }]
    const differencesHash = sha256(differences)
    const calls = []
    const confirming = adapter(
      {
        evaluateCompatibility: async (args) => {
          calls.push({ name: 'evaluateCompatibility', args })
          return {
            ok: true,
            verdict: 'require_confirmation',
            differences,
            differencesHash,
            reason: 'unknown_compatibility'
          }
        }
      },
      calls
    )
    const ctx = run({ dataAdapter: confirming })
    const pending = await ctx.result()
    expect(pending.outcome.code).toBe('confirmation-required')
    expect(pending.state.step).toBe('confirmation')
    expect(pending.state.confirmation).toMatchObject({
      explicit: true,
      snapshotId: 'rp-1',
      differencesHash,
      targetVersion: '1.4.319'
    })
    expect(ctx.switches()).toBe(0)
    expect(calls.map((call) => call.name)).toEqual([
      'precheckAndSuspend',
      'createAndVerifyRecoveryPoint',
      'evaluateCompatibility'
    ])

    const confirmation = buildConfirmation({
      targetId: 'official',
      operationId: 'op-1',
      acknowledgedAt: NOW,
      snapshotId: 'rp-1',
      differencesHash,
      targetVersion: '1.4.319',
      sealId: 'seal-1'
    })
    const resumed = await runRecoveryTransaction({
      state: pending.state,
      adapter: confirming,
      host: ctx.host,
      input: { confirmation, businessChecks: [{ name: 'synthetic', passed: true }] },
      now: () => NOW
    })
    expect(resumed.outcome.ok).toBe(true)
    expect(calls.map((call) => call.name)).toEqual([
      'precheckAndSuspend',
      'createAndVerifyRecoveryPoint',
      'evaluateCompatibility',
      'precheckAndSuspend',
      'createAndVerifyRecoveryPoint',
      'evaluateCompatibility',
      'restoreWithConfirmation',
      'evaluatePublicRestore',
      'evaluatePublicRestore',
      'verifyAfterRestart'
    ])
    expect(ctx.switches()).toBe(1)
    expect(resumeInput(pending.state, {})).toEqual({ resumeFromId: 'rp-1' })
  })
})
