import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createRecoveryTestScene,
  seedProfileDatabase,
  type RecoveryTestScene
} from './data-recovery.test-fixture'
import {
  createAndVerifyRecoveryPoint,
  evaluateCompatibility,
  precheckAndSuspend,
  restoreWithConfirmation,
  sealLatestData,
  verifyAfterRestart,
  verifySeal,
  differencesHash,
  collectInventory
} from './index'
import { entryKey } from './recovery-manifest'
import { sha256 } from './local-recovery-fs'
import {
  exportProfileStateJson,
  importProfileStateJson
} from '../../persistence/profile-state/documents/profile-state-documents'
import { openProfileStateDatabaseReadOnly } from '../../persistence/profile-state/database/profile-state-database'
import type { TargetBuild } from './types'

const scenes: RecoveryTestScene[] = []
afterEach(() => {
  for (const scene of scenes.splice(0)) {
    scene.cleanup()
  }
})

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

describe('whole recovery journey with committed WAL content', () => {
  it('keeps WAL-committed business records through point, seal, confirmation and restore', async () => {
    const created = scene()
    const opened = seedProfileDatabase(created)
    importProfileStateJson(
      opened.db,
      JSON.stringify({ chat: { message: 'wal-committed-record' }, bot: { state: 'busy' } })
    )
    created.writeUserData('orca-data.json', '{"legacy":true}')
    created.writeOrcaHome('bots/bot-a/SOUL.md', 'soul')
    created.writeAttachment('agent-session-attachments/one.png', 'attachment')
    opened.close()
    const pre = await precheckAndSuspend({
      ...layout(created),
      fs: created.fs,
      ownershipResolved: true,
      writersStopped: true,
      suspensionSemantics: target().suspensionSemantics
    })
    expect(pre.ok).toBe(true)
    if (!pre.ok) {
      throw new Error(pre.detail)
    }
    expect(pre.verification).toBe('pre-start-offline')

    const point = await createAndVerifyRecoveryPoint({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace
    })
    expect(point.ok).toBe(true)
    if (!point.ok) {
      throw new Error(point.detail)
    }

    const latest = await collectInventory(layout(created), created.fs)
    if (!latest.ok) {
      throw new Error(latest.detail)
    }
    const compat = evaluateCompatibility({
      recoveryPoint: point.recoveryPoint,
      verifiedCopy: true,
      target: target(),
      latest: {
        inventoryHash: latest.preflight.inventoryHash,
        newestRecordAt: 500,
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
      }
    })
    expect(compat.verdict).toBe('require_confirmation')
    const planHash = differencesHash(compat.differences)

    const sealed = await sealLatestData({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPoint: point.recoveryPoint,
      inventoryHash: latest.preflight.inventoryHash,
      differenceHash: planHash
    })
    expect(sealed.ok).toBe(true)
    if (!sealed.ok) {
      throw new Error(sealed.detail)
    }
    expect(await verifySeal(created.fs, created.recoveryRoot, sealed.seal)).toBeNull()

    const current = await collectInventory(layout(created), created.fs)
    if (!current.ok) {
      throw new Error(current.detail)
    }
    const confirmed = {
      explicit: true as const,
      targetBuildId: target().buildId,
      recoveryPointId: point.recoveryPoint.id,
      differencesHash: planHash,
      sealId: sealed.seal.id,
      acknowledgedAt: 1
    }
    const restored = await restoreWithConfirmation({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPoint: point.recoveryPoint,
      target: target(),
      verdict: compat.verdict,
      restartPermission: 'declared',
      differences: compat.differences,
      newestRecordAt: 500,
      snapshotIdentityDomains: ['local-default'],
      noPendingReplay: true,
      confirmation: confirmed,
      verifiedCopy: true,
      writersStopped: true,
      inventoryHash: sealed.seal.inventoryHash,
      sealInventoryHash: sealed.seal.inventoryHash,
      seal: sealed.seal
    })
    expect(restored.ok).toBe(true)
    if (!restored.ok) {
      throw new Error(restored.detail)
    }
    expect(restored.restoredFiles).toBeGreaterThan(0)
    expect(restored.verification).toBe('pre-start-offline')

    const database = join(created.userDataPath, 'profiles', 'profile-a', 'profile-state.db')
    const read = openProfileStateDatabaseReadOnly(database, 'profile-a')
    let state: unknown
    try {
      state = JSON.parse(exportProfileStateJson(read.db))
    } finally {
      read.db.close()
    }
    expect(state).toMatchObject({ chat: { message: 'wal-committed-record' } })
    const post = await verifyAfterRestart({
      ...layout(created),
      fs: created.fs,
      recoveryPoint: point.recoveryPoint,
      suspension: restored.suspension,
      businessChecks: [{ name: 'wal-record', passed: true }],
      writableDatabaseChanged: true
    })
    expect(post.verdict).toBe('consistent')
    expect(post.disposition?.release).toBe('explicit')
    expect(sha256(readFileSync(database))).toBeDefined()
  })

  it('refuses an automatic switch when replay evidence is absent', async () => {
    const created = scene()
    const opened = seedProfileDatabase(created)
    created.writeUserData('orca-data.json', '{}')
    const point = await createAndVerifyRecoveryPoint({
      ...layout(created),
      fs: created.fs,
      freeSpace: created.freeSpace
    })
    if (!point.ok) {
      throw new Error(point.detail)
    }
    const compat = evaluateCompatibility({
      recoveryPoint: point.recoveryPoint,
      verifiedCopy: true,
      target: target(),
      latest: {
        inventoryHash: point.recoveryPoint.inventoryHash,
        newestRecordAt: 100,
        knownSchemaVersion: 3,
        profileIds: ['profile-a'],
        identityDomains: ['local-default'],
        noPendingReplay: false
      },
      snapshot: {
        schemaVersion: 3,
        profileIds: ['profile-a'],
        identityDomains: ['local-default'],
        newestRecordAt: 100,
        featureSet: ['chat', 'bots']
      }
    })
    expect(compat.verdict).toBe('refuse')
    expect(compat.reason).toBe('pending_replay_risk')
    opened.close()
    expect(
      entryKey({ root: 'userData', rootIndex: 0, relativePath: 'orca-data.json' })
    ).toBeDefined()
  })
})
