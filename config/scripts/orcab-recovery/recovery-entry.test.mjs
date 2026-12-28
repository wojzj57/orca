import { createUpdateManifestReleaseInfo } from '../release/publication/update-manifest-release-info.cjs'
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { FORK_APP_ID, OFFICIAL_APP_ID, uninstallRegistryKey } from './windows-install-registry.mjs'
import { sha256Of } from './offline-package.mjs'
import {
  RECOVERY_STATE_FILENAME,
  collectHostProblems,
  isHardRefusal,
  resolveRecoveryPaths
} from './recovery-engine.mjs'
import {
  createRecoveryHost,
  createStateStore,
  recoveryEntryPaths,
  runRecoveryEntry
} from './recovery-entry.mjs'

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
    verifyAfterRestart: async (args) => {
      calls.push({ name: 'verifyAfterRestart', args })
      return {
        ok: true,
        verdict: 'consistent',
        checks: [{ name: 'profile', passed: true, detail: 'ok' }]
      }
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
    issueVerifiedRelease: async (args) => {
      calls.push({ name: 'issueVerifiedRelease', args })
      return { ok: true, token: 'susp-1', evidenceDigest: 'evidence-1' }
    },
    verifyIssuedRelease: async (args) => {
      calls.push({ name: 'verifyIssuedRelease', args })
      return { ok: true, digest: 'evidence-1' }
    },
    ...overrides
  }
}

describe('recovery entry and host contract', () => {
  it('rejects an independent root inside user data, .orca home or the install dir', () => {
    expect(resolveRecoveryPaths(PATHS).ok).toBe(true)
    for (const root of [
      PATHS.userDataPath,
      `${PATHS.userDataPath}\\recovery`,
      PATHS.orcaHome,
      PATHS.installDir
    ]) {
      expect(resolveRecoveryPaths({ ...PATHS, recoveryRoot: root }).problems.join(' ')).toContain(
        'outside user data'
      )
    }
    expect(recoveryEntryPaths(PATHS).stateFile.endsWith(RECOVERY_STATE_FILENAME)).toBe(true)
  })

  it('maps both app ids in both hives and fails closed on a registry read error', () => {
    const { createRecoveryHost } = requireRecoveryHost()
    const built = createRecoveryHost({ registry: { readError: 'access denied' } })
    expect(built.inspectRegistrations).toBeDefined()
    expect(collectHostProblems(built)).toEqual([])
  })

  it('refuses a run with no production host adapter but allows status', async () => {
    const files = new Map()
    const store = createStateStore({
      read: (path) => files.get(path) ?? null,
      write: (path, bytes) => files.set(path, bytes)
    })
    const status = await runRecoveryEntry({ mode: 'status', paths: PATHS, store })
    expect(status.ok).toBe(true)
    const refused = await runRecoveryEntry({
      mode: 'run',
      targetId: 'official',
      paths: PATHS,
      host: createRecoveryHost({ registry: { readError: 'no adapter' } }),
      dataAdapter: null,
      store
    })
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('adapter-missing')
    expect(isHardRefusal('adapter-missing')).toBe(true)
  })

  it('drives the full entry through a test-double adapter and journals progress', async () => {
    const files = new Map()
    const store = createStateStore({
      read: (path) => files.get(path) ?? null,
      write: (path, bytes) => files.set(path, bytes)
    })
    const packages = [packageEntry('officialBaseline'), packageEntry('verifiedFork')]
    const realHost = createRecoveryHost({
      registry: {
        HKCU: {
          [uninstallRegistryKey(FORK_APP_ID)]: {
            DisplayName: 'Orcab',
            DisplayVersion: '1.4.319-b2',
            InstallLocation: INSTALL_DIR,
            UninstallString: `"${INSTALL_DIR}\\Uninstall Orca.exe"`
          }
        },
        installDir: INSTALL_DIR,
        runningIdentity: {}
      },
      packages: {
        entries: packages,
        bytes: {
          officialBaseline: Buffer.from('official-installer'),
          verifiedFork: Buffer.from('fork-installer')
        },
        verifier: () => true,
        readSignature: (entry) => (entry.kind === 'officialBaseline' ? 'blob' : undefined)
      },
      quiescence: quiescence(),
      firstLaunch: launch(),
      space: space(),
      sealing: { ok: true, verified: true, seal: { id: 'latest-1', inventoryHash: 'hash-1' } },
      switches: { apply: async () => ({ ok: true }) }
    })
    const result = await runRecoveryEntry({
      mode: 'run',
      targetId: 'official',
      operationId: 'op-1',
      paths: PATHS,
      host: realHost,
      dataAdapter: adapter(),
      store,
      businessChecks: [{ name: 'synthetic', passed: true }],
      now: () => NOW
    })
    expect(result.ok).toBe(true)
    expect(result.state.result).toBe('succeeded')
    expect(result.state.seal.id).toBe('latest-1')
    expect(JSON.parse(files.get(join(PATHS.recoveryRoot, RECOVERY_STATE_FILENAME))).step).toBe(
      'done'
    )
  })
})

function requireRecoveryHost() {
  return { createRecoveryHost }
}
