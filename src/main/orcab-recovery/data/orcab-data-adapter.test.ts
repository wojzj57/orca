import { existsSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createRecoveryTestScene,
  seedProfileDatabase,
  type RecoveryTestScene
} from './data-recovery.test-fixture'
import {
  createAndVerifyRecoveryPoint,
  createRecoveryAdapter,
  evaluateCompatibility,
  precheckAndSuspend,
  restoreWithConfirmation,
  sealLatestData,
  verifyAfterRestart,
  verifySeal,
  differencesHash,
  readSuspensionSentinel,
  collectInventory
} from './index'
import { entryKey, readManifest } from './recovery-manifest'
import type { CompatibilityInput, RecoveryPoint, RestoreInput, TargetBuild } from './types'

const scenes: RecoveryTestScene[] = []
const afterEachCleanup = (): void => {
  for (const scene of scenes.splice(0)) {
    scene.cleanup()
  }
}
afterEach(afterEachCleanup)

function scene(): RecoveryTestScene {
  const created = createRecoveryTestScene()
  scenes.push(created)
  return created
}

function layout(created: RecoveryTestScene) {
  return {
    userDataPath: created.userDataPath,
    orcaHome: created.orcaHome,
    recoveryRoot: created.recoveryRoot,
    extraRoots: [created.attachmentRoot]
  }
}

function target(): TargetBuild {
  return {
    buildId: 'orcab-target',
    schemaVersions: [3],
    featureSet: ['chat', 'bots'],
    suspensionSemantics: { buildId: 'orcab-target', kind: 'sentinel-v1' },
    noReplayGuarantee: true
  }
}

function seed(created: RecoveryTestScene): void {
  const opened = seedProfileDatabase(created)
  created.writeUserData('orca-data.json', '{"legacy":true}')
  created.writeUserData('attachments/chat/one.png', 'attachment-bytes')
  created.writeOrcaHome('bots/bot-a/SOUL.md', 'soul')
  created.writeOrcaHome('bots/bot-a/MEMORY.md', 'memory')
  created.writeOrcaHome('automations/schedules.json', '{"schedules":[]}')
  created.writeOrcaHome('telegram/state.json', '{"connector":true}')
  created.writeAttachment('agent-session-attachments/two.png', 'other-attachment')
  created.writeUserData('Cache/cached.bin', 'cache')
  created.writeUserData('session.lock', 'lock')
  created.writeUserData('bot-share-phone-credential-outbox.json', 'secret')
  opened.close()
}

async function precheck(created: RecoveryTestScene) {
  return precheckAndSuspend({
    ...layout(created),
    fs: created.fs,
    ownershipResolved: true,
    writersStopped: true,
    suspensionSemantics: target().suspensionSemantics
  })
}

async function point(created: RecoveryTestScene): Promise<RecoveryPoint> {
  const result = await createAndVerifyRecoveryPoint({
    ...layout(created),
    fs: created.fs,
    freeSpace: created.freeSpace
  })
  expect(result.ok).toBe(true)
  if (!result.ok) {
    throw new Error(result.detail)
  }
  return result.recoveryPoint
}

function compatibility(
  _created: RecoveryTestScene,
  recoveryPoint: RecoveryPoint,
  overrides: Partial<CompatibilityInput> = {}
) {
  return {
    recoveryPoint,
    verifiedCopy: true,
    target: target(),
    latest: {
      inventoryHash: recoveryPoint.inventoryHash,
      newestRecordAt: 100,
      knownSchemaVersion: 3,
      profileIds: ['profile-a'],
      identityDomains: ['local-default'],
      noPendingReplay: true
    },
    snapshot: {
      schemaVersion: 3,
      profileIds: ['profile-a'],
      identityDomains: ['local-default'],
      newestRecordAt: 100,
      featureSet: ['chat', 'bots']
    },
    ...overrides
  }
}

describe('orcab recovery data adapter', () => {
  it('creates a verifiable recovery point over real SQLite + WAL, attachments, bots, connectors and .orca state', async () => {
    const created = scene()
    seed(created)
    const checked = await precheck(created)
    expect(checked.ok).toBe(true)
    if (!checked.ok) {
      throw new Error(checked.detail)
    }
    expect(checked.verification).toBe('pre-start-offline')
    expect(checked.suspension.provesWritersStopped).toBe(false)
    expect(checked.preflight.profiles).toEqual([{ id: 'profile-a', storage: 'sqlite-only' }])
    expect(checked.preflight.excluded.map((entry) => entry.reason)).toContain('credential-or-lock')
    expect(checked.preflight.excluded.map((entry) => entry.reason)).toContain('runtime-or-cache')
    const kinds = new Set(checked.preflight.inventory.map((entry) => entry.kind))
    expect(kinds.has('sqlite-primary')).toBe(true)
    expect(checked.preflight.inventory.some((entry) => entry.kind.startsWith('sqlite-'))).toBe(true)
    expect(kinds.has('attachment')).toBe(true)
    expect(kinds.has('bot-state')).toBe(true)
    expect(kinds.has('connector-state')).toBe(true)
    expect(kinds.has('scheduler-state')).toBe(true)

    const recoveryPoint = await point(created)
    const manifest = await readManifest(created.fs, recoveryPoint.manifestPath)
    expect(manifest).not.toBeNull()
    const sqlite = manifest!.entries.find((entry) => entry.kind === 'sqlite-primary')!
    expect(manifest!.entries.some((entry) => entry.kind.startsWith('sqlite-'))).toBe(true)
    const copy = await created.fs.readFile(
      join(
        created.recoveryRoot,
        'points',
        recoveryPoint.id,
        'copies',
        Buffer.from(entryKey(sqlite)).toString('hex')
      )
    )
    expect(copy.byteLength).toBe(sqlite.size)
    expect(
      await created.fs.verifySqlite!(
        join(
          created.recoveryRoot,
          'points',
          recoveryPoint.id,
          'copies',
          Buffer.from(entryKey(sqlite)).toString('hex')
        ),
        'profile-a'
      )
    ).toBe(true)
    expect((await readSuspensionSentinel(created.fs, created.recoveryRoot))?.scopes).toBe(
      'declared-sentinel-v1-only'
    )
  })

  it('refuses an unresolved layout, active writers and symlink-bearing trees', async () => {
    const created = scene()
    seed(created)
    const unresolved = await precheckAndSuspend({
      ...layout(created),
      fs: created.fs,
      ownershipResolved: false,
      writersStopped: true
    })
    expect(unresolved).toMatchObject({ ok: false, reason: 'unresolved_layout' })
    const active = await precheckAndSuspend({
      ...layout(created),
      fs: created.fs,
      ownershipResolved: true,
      writersStopped: false
    })
    expect(active).toMatchObject({ ok: false, reason: 'not_quiescent' })
    symlinkSync(created.attachmentRoot, join(created.userDataPath, 'linked'), 'dir')
    const linked = await precheck(created)
    expect(linked).toMatchObject({ ok: false, reason: 'symlink_in_tree' })
  })

  it('refuses insufficient space before writing any copy and resumes an interrupted point by id', async () => {
    const created = scene()
    seed(created)
    created.setFreeBytes(1)
    const refused = await createAndVerifyRecoveryPoint({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace
    })
    expect(refused).toMatchObject({ ok: false, reason: 'insufficient_space' })
    expect(existsSync(join(created.recoveryRoot, 'points'))).toBe(false)
    created.setFreeBytes(1 << 30)
    const id = 'interrupted-point'
    const interrupted = await createAndVerifyRecoveryPoint({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPointId: id,
      failAfterCopies: 2
    })
    expect(interrupted).toMatchObject({ ok: false, reason: 'io_error' })
    const resumed = await createAndVerifyRecoveryPoint({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPointId: id
    })
    expect(resumed.ok).toBe(true)
    if (!resumed.ok) {
      throw new Error(resumed.detail)
    }
    expect(resumed.copies).toBeGreaterThan(0)
    const manifest = await readManifest(created.fs, resumed.recoveryPoint.manifestPath)
    expect(manifest?.entries.length).toBeGreaterThan(2)
    const again = await createAndVerifyRecoveryPoint({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPointId: id
    })
    expect(again.ok).toBe(true)
    if (again.ok) {
      expect(again.copies).toBe(0)
    }
  })

  it('defaults to refusing unknown compatibility, identity crossing and replay risk', async () => {
    const created = scene()
    seed(created)
    const recoveryPoint = await point(created)
    expect(
      evaluateCompatibility(
        compatibility(created, recoveryPoint, {
          snapshot: { ...compatibility(created, recoveryPoint).snapshot, schemaVersion: 99 }
        })
      )
    ).toMatchObject({ verdict: 'refuse', reason: 'unknown_compatibility' })
    expect(
      evaluateCompatibility(
        compatibility(created, recoveryPoint, {
          latest: {
            ...compatibility(created, recoveryPoint).latest,
            identityDomains: ['other-account']
          }
        })
      )
    ).toMatchObject({ verdict: 'refuse', reason: 'identity_mismatch' })
    expect(
      evaluateCompatibility(
        compatibility(created, recoveryPoint, {
          latest: { ...compatibility(created, recoveryPoint).latest, noPendingReplay: false }
        })
      )
    ).toMatchObject({ verdict: 'refuse', reason: 'pending_replay_risk' })
    expect(
      evaluateCompatibility(
        compatibility(created, recoveryPoint, {
          target: { ...target(), noReplayGuarantee: false }
        })
      )
    ).toMatchObject({ verdict: 'refuse', reason: 'restart_permission_required' })
    expect(evaluateCompatibility(compatibility(created, recoveryPoint))).toMatchObject({
      verdict: 'reuse_latest'
    })
  })

  it('seals the newest state and restores only under an exact, re-verified confirmation', async () => {
    const created = scene()
    seed(created)
    const recoveryPoint = await point(created)
    const current = await collectInventory(layout(created), created.fs)
    if (!current.ok) {
      throw new Error(current.detail)
    }
    const compat = evaluateCompatibility(
      compatibility(created, recoveryPoint, {
        latest: { ...compatibility(created, recoveryPoint).latest, newestRecordAt: 200 }
      })
    )
    expect(compat.verdict).toBe('require_confirmation')
    expect(compat.differences.some((difference) => difference.kind === 'time')).toBe(true)
    const planHash = differencesHash(compat.differences)
    const sealed = await sealLatestData({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPoint,
      inventoryHash: undefined,
      differenceHash: planHash
    })
    expect(sealed.ok).toBe(true)
    if (!sealed.ok) {
      throw new Error(sealed.detail)
    }
    expect(await verifySeal(created.fs, created.recoveryRoot, sealed.seal)).toBeNull()
    const base: Omit<RestoreInput, 'confirmation'> = {
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPoint,
      target: target(),
      verdict: 'require_confirmation',
      restartPermission: 'declared',
      differences: compat.differences,
      newestRecordAt: 200,
      snapshotIdentityDomains: ['local-default'],
      noPendingReplay: true,
      verifiedCopy: true,
      writersStopped: true,
      inventoryHash: sealed.seal.inventoryHash,
      sealInventoryHash: sealed.seal.inventoryHash,
      seal: sealed.seal
    }
    expect(await restoreWithConfirmation(base)).toMatchObject({
      ok: false,
      reason: 'confirmation_required'
    })
    expect(
      await restoreWithConfirmation({
        ...base,
        confirmation: {
          explicit: true,
          targetBuildId: 'another-build',
          recoveryPointId: recoveryPoint.id,
          differencesHash: planHash,
          sealId: sealed.seal.id,
          acknowledgedAt: 1
        }
      })
    ).toMatchObject({ ok: false, reason: 'confirmation_required' })
    expect(
      await restoreWithConfirmation({
        ...base,
        confirmation: {
          explicit: true,
          targetBuildId: target().buildId,
          recoveryPointId: recoveryPoint.id,
          differencesHash: planHash,
          sealId: 'wrong-seal',
          acknowledgedAt: 1
        }
      })
    ).toMatchObject({ ok: false, reason: 'confirmation_required' })
    const restored = await restoreWithConfirmation({
      ...base,
      confirmation: {
        explicit: true,
        targetBuildId: target().buildId,
        recoveryPointId: recoveryPoint.id,
        differencesHash: planHash,
        sealId: sealed.seal.id,
        acknowledgedAt: 1
      }
    })
    expect(restored.ok).toBe(true)
    if (!restored.ok) {
      throw new Error(restored.detail)
    }
    expect(restored.restoredFiles).toBeGreaterThan(0)
    expect(restored.sealed?.id).toBe(sealed.seal.id)
    expect(created.readUserData('orca-data.json')).toBe('{"legacy":true}')
    const after = await verifyAfterRestart({
      ...layout(created),
      fs: created.fs,
      recoveryPoint,
      suspension: restored.suspension,
      businessChecks: [{ name: 'chat-read', passed: true }]
    })
    expect(after.verdict).toBe('consistent')
    expect(after.disposition).toMatchObject({ outcome: 'complete', release: 'explicit' })
  })

  it('refuses a changed state, a corrupt copy and a refuse verdict without touching business data', async () => {
    const created = scene()
    seed(created)
    const recoveryPoint = await point(created)
    const current = await collectInventory(layout(created), created.fs)
    if (!current.ok) {
      throw new Error(current.detail)
    }
    const compat = evaluateCompatibility(compatibility(created, recoveryPoint))
    const base = {
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPoint,
      target: target(),
      restartPermission: 'declared' as const,
      differences: compat.differences,
      newestRecordAt: 100,
      snapshotIdentityDomains: ['local-default'],
      noPendingReplay: true,
      verifiedCopy: true,
      writersStopped: true,
      inventoryHash: current.preflight.inventoryHash
    }
    expect(await restoreWithConfirmation({ ...base, verdict: 'refuse' })).toMatchObject({
      ok: false,
      reason: 'unknown_compatibility'
    })
    created.writeUserData('orca-data.json', '{"legacy":false}')
    expect(await restoreWithConfirmation({ ...base, verdict: 'reuse_latest' })).toMatchObject({
      ok: false,
      reason: 'state_changed'
    })
    writeFileSync(
      join(
        created.recoveryRoot,
        'points',
        recoveryPoint.id,
        'copies',
        Buffer.from('userData:0:orca-data.json').toString('hex')
      ),
      'corrupt'
    )
    expect(await restoreWithConfirmation({ ...base, verdict: 'reuse_latest' })).toMatchObject({
      ok: false,
      reason: 'copy_unverifiable'
    })
    expect(created.readUserData('orca-data.json')).toBe('{"legacy":false}')
  })

  it('keeps a failed post-startup check suspended and does not require byte-identical writable databases', async () => {
    const created = scene()
    seed(created)
    const recoveryPoint = await point(created)
    const checked = await precheck(created)
    expect(checked.ok).toBe(true)
    if (!checked.ok) {
      throw new Error(checked.detail)
    }
    const after = await verifyAfterRestart({
      ...layout(created),
      fs: created.fs,
      recoveryPoint,
      suspension: checked.suspension,
      businessChecks: [{ name: 'bot-mail-replay', passed: false }],
      writableDatabaseChanged: true
    })
    expect(after.verdict).toBe('inconsistent')
    expect(after.disposition).toMatchObject({ outcome: 'fail', release: 'none' })
    expect((await readSuspensionSentinel(created.fs, created.recoveryRoot))?.release).toBe(
      'explicit'
    )
  })

  it('exports a real adapter factory whose free space reads the temporary root', async () => {
    const created = scene()
    const adapter = createRecoveryAdapter()
    expect(await adapter.freeSpace.availableBytes(created.recoveryRoot)).toBeGreaterThan(0)
    expect(typeof adapter.fs.snapshotSqlite).toBe('function')
    expect(existsSync(created.userDataPath)).toBe(true)
  })
})
