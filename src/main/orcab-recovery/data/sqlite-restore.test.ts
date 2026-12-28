import { join } from 'node:path'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createRecoveryTestScene, seedProfileDatabase } from './data-recovery.test-fixture'
import {
  collectInventory,
  createAndVerifyRecoveryPoint,
  differencesHash,
  restoreWithConfirmation,
  sealLatestData
} from './index'
import { openProfileStateDatabaseReadOnly } from '../../persistence/profile-state/database/profile-state-database'
import {
  importProfileStateJson,
  exportProfileStateJson
} from '../../persistence/profile-state/documents/profile-state-documents'
import type { RestoreInput } from './types'

it('keeps committed WAL records through interrupted replacement, then switches once on retry', async () => {
  const scene = createRecoveryTestScene()
  const { fs, userDataPath, orcaHome, recoveryRoot, freeSpace } = scene
  const io = { fs, userDataPath, orcaHome, recoveryRoot, freeSpace }
  const profile = join(userDataPath, 'profiles', 'profile-a', 'profile-state.db')
  const family = ['', '-wal', '-shm']
  const scratch = join(scene.root, 'closed')
  mkdirSync(scratch)
  function saveFamily(target: string) {
    for (const suffix of family) {
      copyFileSync(profile + suffix, target + suffix)
    }
  }
  function record() {
    const view = join(scratch, 'inspect.db')
    if (existsSync(`${profile}-wal`)) {
      saveFamily(view)
    } else {
      for (const suffix of family) {
        rmSync(view + suffix, { force: true })
      }
      copyFileSync(profile, view)
    }
    const reader = openProfileStateDatabaseReadOnly(view, 'profile-a')
    try {
      return JSON.parse(exportProfileStateJson(reader.db)).chat.message
    } finally {
      reader.db.close()
    }
  }
  try {
    const opened = seedProfileDatabase(scene)
    const saved = join(scratch, 'saved.db')
    const point = await createAndVerifyRecoveryPoint(io)
    try {
      importProfileStateJson(opened.db, JSON.stringify({ chat: { message: 'committed-in-wal' } }))
      saveFamily(saved)
    } finally {
      opened.close()
    }
    if (!point.ok) {
      throw new Error(point.detail)
    }
    for (const suffix of family) {
      copyFileSync(saved + suffix, profile + suffix)
    }
    const before = family.map((suffix) => readFileSync(profile + suffix))
    expect(before[1].length).toBeGreaterThan(0)
    expect(record()).toBe('committed-in-wal')
    const current = await collectInventory(io, fs)
    if (!current.ok) {
      throw new Error(current.detail)
    }
    const hash = differencesHash([])
    const sealed = await sealLatestData({
      ...io,
      recoveryPoint: point.recoveryPoint,
      differenceHash: hash
    })
    if (!sealed.ok) {
      throw new Error(sealed.detail)
    }
    const args: RestoreInput = {
      ...io,
      seal: sealed.seal,
      inventoryHash: current.preflight.inventoryHash,
      sealInventoryHash: sealed.seal.inventoryHash,
      recoveryPoint: point.recoveryPoint,
      target: {
        buildId: '1.4.322-b1',
        noReplayGuarantee: true,
        schemaVersions: [1],
        featureSet: [],
        suspensionSemantics: { kind: 'sentinel-v1', buildId: '1.4.322-b1' }
      },
      verdict: 'require_confirmation',
      restartPermission: 'declared',
      differences: [],
      newestRecordAt: 1,
      snapshotIdentityDomains: [],
      noPendingReplay: true,
      verifiedCopy: true,
      writersStopped: true,
      confirmation: {
        explicit: true,
        targetBuildId: '1.4.322-b1',
        recoveryPointId: point.recoveryPoint.id,
        differencesHash: hash,
        sealId: sealed.seal.id,
        acknowledgedAt: 1
      }
    }
    const original = () => {
      for (const [i, suffix] of family.entries()) {
        expect(readFileSync(profile + suffix).equals(before[i])).toBe(true)
      }
    }
    for (const change of [
      { writersStopped: false },
      { seal: undefined },
      { freeSpace: { availableBytes: async () => 0 } },
      {
        fs: {
          ...fs,
          readFile: async (path: string) =>
            path.endsWith('.new.tmp') ? Buffer.from('invalid stage') : fs.readFile(path)
        }
      }
    ]) {
      expect((await restoreWithConfirmation({ ...args, ...change })).ok).toBe(false)
      original()
    }
    let injected = false
    const interrupted = await restoreWithConfirmation({
      ...args,
      fs: {
        ...fs,
        publish: async (source, dest) => {
          if (!injected && source.endsWith('.new.tmp')) {
            injected = true
            throw new Error('publication interrupted')
          }
          return fs.publish!(source, dest)
        }
      }
    })
    expect(injected).toBe(true)
    expect(interrupted).toMatchObject({ ok: false, reason: 'io_error' })
    original()
    expect(record()).toBe('committed-in-wal')
    let failedPublish = false
    const powerLoss = await restoreWithConfirmation({
      ...args,
      fs: {
        ...fs,
        publish: async (source, dest) => {
          if (source.endsWith('.new.tmp') || failedPublish) {
            failedPublish = true
            throw new Error('interrupted during rollback')
          }
          return fs.publish!(source, dest)
        }
      }
    })
    expect(powerLoss).toMatchObject({ ok: false, reason: 'io_error' })
    expect(failedPublish).toBe(true)
    expect(existsSync(profile)).toBe(false)
    const resumed = await restoreWithConfirmation(args)
    if (!resumed.ok) {
      throw new Error(resumed.detail)
    }
    expect(record()).toBe('before-switch')
    expect(existsSync(`${profile}-wal`)).toBe(false)
    expect((await restoreWithConfirmation(args)).ok).toBe(false)
    expect(record()).toBe('before-switch')
  } finally {
    scene.cleanup()
  }
})
