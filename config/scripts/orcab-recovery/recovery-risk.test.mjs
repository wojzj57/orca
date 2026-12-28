import { createUpdateManifestReleaseInfo } from '../release/publication/update-manifest-release-info.cjs'
import { FORK_APP_ID, OFFICIAL_APP_ID, classifyRegistration } from './windows-install-registry.mjs'
import { sha256Of } from './offline-package.mjs'
import {
  assertResumableState,
  buildConfirmation,
  cancelRecovery,
  initialState,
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

describe('recovery transaction: risk refusals before the first destructive step', () => {
  it.each([
    [
      'twin registration',
      {
        host: {
          inspectRegistrations: async () => ({
            ok: true,
            registrations: registrations({
              'HKCU|com.stablyai.orca': { displayName: 'Orca' },
              'HKCU|com.wojzj57.orca': { displayName: 'Orcab' }
            }),
            installDir: INSTALL_DIR
          })
        }
      },
      'registration-unsafe'
    ],
    [
      'incomplete registration inventory',
      {
        host: {
          inspectRegistrations: async () => ({
            ok: true,
            registrations: forkRegistered().slice(0, 3),
            installDir: INSTALL_DIR
          })
        }
      },
      'incomplete-inventory'
    ],
    [
      'unreadable registration',
      {
        host: {
          inspectRegistrations: async () => ({
            ok: true,
            registrations: registrations({
              'HKCU|com.wojzj57.orca': { readError: 'access denied' }
            }),
            installDir: INSTALL_DIR
          })
        }
      },
      'registration-unsafe'
    ],
    [
      'historical uninstaller path mismatch',
      {
        host: {
          inspectRegistrations: async () => ({
            ok: true,
            registrations: (() => {
              const rows = forkRegistered()
              rows[2] = classifyRegistration({
                hive: 'HKCU',
                appId: FORK_APP_ID,
                displayName: 'Orcab',
                displayVersion: '1.4.319-b2',
                installLocation: INSTALL_DIR,
                uninstallString: '"C:\\Legacy\\Uninstall Orca.exe"'
              })
              return rows
            })()
          })
        }
      },
      'registration-unsafe'
    ],
    [
      'unverified rollback inventory',
      {
        host: {
          verifyPackages: async () => ({ ok: true, packages: [packageEntry('officialBaseline')] })
        }
      },
      'package-untrusted'
    ],
    [
      'wrong official baseline version',
      {
        host: {
          verifyPackages: async () => ({
            ok: true,
            packages: [
              { ...packageEntry('officialBaseline'), version: '1.4.316', tag: 'v1.4.316' },
              packageEntry('verifiedFork')
            ]
          })
        }
      },
      'package-untrusted'
    ],
    [
      'official baseline from fork source',
      {
        host: {
          verifyPackages: async () => ({
            ok: true,
            packages: [
              {
                ...packageEntry('officialBaseline'),
                repository: 'wojzj57/orca',
                source:
                  'https://github.com/wojzj57/orca/releases/download/v1.4.319/orca-windows-setup.exe'
              },
              packageEntry('verifiedFork')
            ]
          })
        }
      },
      'package-untrusted'
    ],
    [
      'live process not proven stopped',
      {
        host: {
          collectQuiescence: async () =>
            quiescence({ processesStopped: { ok: false, checkedAt: NOW } })
        }
      },
      'quiescence-unproven'
    ],
    [
      'live user-data writer not proven stopped',
      {
        host: {
          collectQuiescence: async () =>
            quiescence({ writersStopped: { ok: false, checkedAt: NOW } })
        }
      },
      'quiescence-unproven'
    ],
    [
      'bot or connector not proven stopped',
      {
        host: {
          collectQuiescence: async () =>
            quiescence({ botsAndConnectorsStopped: { ok: false, checkedAt: NOW } })
        }
      },
      'quiescence-unproven'
    ],
    [
      'suspension marker without replay-free evidence',
      {
        host: {
          collectQuiescence: async () => quiescence({ replayFreeEvidence: false, replayFree: null })
        }
      },
      'quiescence-unproven'
    ],
    [
      'unsupported suspension semantics',
      {
        host: {
          collectQuiescence: async () =>
            quiescence({ replayFreeEvidence: false, suspensionAppliesToTarget: true })
        }
      },
      'quiescence-unproven'
    ],
    [
      'official first launch could catch up runs',
      { host: { verifyTargetFirstLaunch: async () => launch({ willNotReplayTasks: false }) } },
      'quiescence-unproven'
    ],
    [
      'official first launch could replay remote side effects',
      {
        host: {
          verifyTargetFirstLaunch: async () => launch({ willNotReplayRemoteSideEffects: false })
        }
      },
      'quiescence-unproven'
    ],
    [
      'official could auto-update immediately after rollback',
      {
        host: {
          verifyTargetFirstLaunch: async () =>
            launch({ verifiedOffline: false, willNotReplayRemoteSideEffects: false })
        }
      },
      'quiescence-unproven'
    ],
    [
      'insufficient space',
      { host: { checkSpace: async () => space({ freeBytes: 100, requiredBytes: 1_000_000 }) } },
      'insufficient-space'
    ],
    [
      'missing space check',
      { host: { checkSpace: async () => ({ ok: false, reason: 'disk unreadable' }) } },
      'insufficient-space'
    ]
  ])('refuses %s', async (_label, overrides, expected) => {
    const ctx = run(overrides)
    const result = await ctx.result()
    expect(result.outcome.ok).toBe(false)
    expect(result.outcome.code ?? result.outcome.details?.[0]?.split(':')[0]).toBe(expected)
    expect(ctx.switches()).toBe(0)
    expect(result.state.result).toBe('refused')
    expect(result.state.refusal.hard).toBe(true)
  })

  it('refuses when the production data adapter is missing or an entry point returns ok:false', async () => {
    const cases = [
      null,
      { ...adapter(), productionReady: false },
      adapter({
        precheckAndSuspend: async () => ({
          ok: false,
          reason: 'not_quiescent',
          detail: 'writer still active'
        })
      }),
      adapter({
        createAndVerifyRecoveryPoint: async () => ({
          ok: false,
          reason: 'insufficient_space',
          detail: 'no room'
        })
      }),
      adapter({
        evaluateCompatibility: async () => ({
          ok: true,
          verdict: 'refuse',
          reason: 'unknown_compatibility'
        })
      }),
      adapter({ verifyAfterRestart: async () => ({ ok: true, verdict: 'inconsistent' }) }),
      adapter({ verifyAfterRestart: async () => ({ ok: true, verdict: 'refused' }) })
    ]
    for (let index = 0; index < cases.length; index += 1) {
      const ctx = run({ dataAdapter: cases[index] })
      const result = await ctx.result()
      expect(result.outcome.ok, `case ${index}: ${JSON.stringify(result.outcome)}`).toBe(false)
      expect(
        result.state.refusal.hard ||
          ['switch-failed', 'restart-check-failed'].includes(result.outcome.code)
      ).toBe(true)
    }
  })

  it('never lets a suspension handle claim writers stopped or a marker apply to an old official build', async () => {
    const claiming = adapter({
      precheckAndSuspend: async () => ({
        ok: true,
        suspension: { token: 's', provesWritersStopped: true, scopesDeclaredSupport: false },
        layoutOwnership: {},
        preflight: {}
      })
    })
    const ctx = run({ dataAdapter: claiming })
    const result = await ctx.result()
    expect(result.outcome.code).toBe('quiescence-unproven')
    expect(ctx.switches()).toBe(0)
    const declared = adapter({
      precheckAndSuspend: async () => ({
        ok: true,
        suspension: {
          token: 's',
          provesWritersStopped: false,
          scopesDeclaredSupport: true,
          buildId: null
        },
        layoutOwnership: {},
        preflight: {}
      })
    })
    const declaredCtx = run({ dataAdapter: declared })
    expect((await declaredCtx.result()).outcome.code).toBe('quiescence-unproven')
    expect(declaredCtx.switches()).toBe(0)
  })

  it('refuses a confirmation that does not bind target, recovery point, differences and operation', async () => {
    const differences = [{ path: 'x', kind: 'note', at: 1, delta: 'd' }]
    const differencesHash = sha256(differences)
    const confirming = adapter({
      evaluateCompatibility: async () => ({
        ok: true,
        verdict: 'require_confirmation',
        differences,
        differencesHash,
        reason: 'state_changed'
      })
    })
    const ctx = run({ dataAdapter: confirming })
    const pending = await ctx.result()
    const confirmation = buildConfirmation({
      targetId: 'official',
      operationId: 'op-1',
      acknowledgedAt: NOW,
      snapshotId: 'rp-1',
      differencesHash,
      targetVersion: '1.4.319',
      sealId: 'seal-1'
    })
    for (const bad of [
      { ...confirmation, explicit: false },
      { ...confirmation, targetId: 'previousFork' },
      { ...confirmation, snapshotId: 'rp-other' },
      { ...confirmation, differencesHash: 'other' },
      { ...confirmation, token: 'wrong' },
      { ...confirmation, acknowledgedAt: '2026-12-22T10:00:00.000Z' }
    ]) {
      const result = await runRecoveryTransaction({
        state: pending.state,
        adapter: confirming,
        host: ctx.host,
        input: { confirmation: bad },
        now: () => NOW
      })
      expect(result.outcome.code).toBe('confirmation-required')
      expect(ctx.switches()).toBe(0)
    }
  })

  it('keeps a failed switch recoverable and refuses an automatic reinstall loop', async () => {
    const failing = run({
      host: { applySwitch: async () => ({ ok: false, reason: 'sharing violation' }) }
    })
    const failure = await failing.result()
    expect(failure.outcome.code).toBe('switch-failed')
    expect(failure.state.result).toBe('failed')
    expect(failure.state.recoveryPoint).toEqual(POINT)
    expect(failure.state.attempts.switch).toBe(1)
    expect(assertResumableState(failure.state)).toEqual([])
    const replay = await runRecoveryTransaction({
      state: failure.state,
      adapter: failing.dataAdapter,
      host: failing.host,
      now: () => NOW
    })
    expect(replay.outcome.code).toBe('switch-failed')
    expect(failing.switches()).toBe(0)
  })

  it('cancels by releasing the suspension without dropping the recovery point', async () => {
    const ctx = run({
      dataAdapter: adapter({
        precheckAndSuspend: async () => ({ ok: false, reason: 'not_quiescent', detail: 'early' })
      })
    })
    const refused = await ctx.result()
    const released = []
    const cancellable = adapter({
      releaseSuspension: async (args) => {
        released.push(args)
        return { ok: true }
      }
    })
    const paused = initialState({
      operationId: 'op-1',
      targetId: 'official',
      createdAt: NOW,
      paths: PATHS
    })
    const result = await cancelRecovery({
      state: { ...paused, suspension: { token: 'susp-1' } },
      adapter: cancellable,
      now: () => NOW
    })
    expect(result.ok).toBe(true)
    expect(released).toHaveLength(1)
    expect(result.state.result).toBe('refused')
    expect(refused.state.recoveryPoint).toBeNull()
  })
})
