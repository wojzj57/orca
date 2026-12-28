import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { BotItemsStore } from '../../bots/items/bot-items-store'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import Database from '../../sqlite/sync-database'
import { createRecoveryTestScene, type RecoveryTestScene } from './data-recovery.test-fixture'
import {
  createAndVerifyRecoveryPoint,
  differencesHash,
  inventoryHash,
  precheckAndSuspend,
  readManifest,
  restoreWithConfirmation,
  sealLatestData,
  verifySeal
} from './index'
import { sha256 } from './local-recovery-fs'
import { entryKey, serialize } from './recovery-manifest'
import { verifyCommittedRestore } from './recovery-operations'
import { markRecoveryWrite } from './release-issuance'
import { captureBusinessExpectation } from './restart-verification'
import { restoreTargets, restoreTransactionPath } from './restore-transaction'
import type { Confirmation, RecoveryFs, Result } from './types'

function accepted<T>(value: Result<T>): T {
  if (!value.ok) {
    throw new Error(value.detail)
  }
  return value
}

function seed(scene: RecoveryTestScene, profile: boolean) {
  const dir = profile ? join(scene.userDataPath, 'profiles', 'a') : scene.userDataPath
  mkdirSync(dir, { recursive: true })
  const path = join(dir, profile ? 'profile-state.db' : 'bot-items.sqlite')
  const writer = join(scene.root, 'writer.db')
  if (!profile) {
    BotItemsStore.open(writer).dispose()
  }
  const db = profile ? openProfileStateDatabase(writer, 'a').db : new Database(writer)
  db.exec('PRAGMA wal_autocheckpoint = 0')
  return {
    path,
    close: () => db.close(),
    save(text: string) {
      if (profile) {
        importProfileStateJson(db, JSON.stringify({ chat: { message: text } }))
      } else {
        db.prepare(`INSERT OR REPLACE INTO items(uid,number,owner_bot_id,chat_id,source,title,status,version,last_event_id,last_activity_at,created_at,updated_at)
          VALUES ('item',1,'b','c','{}',?,'done',1,1,1,1,1)`).run(text)
      }
      for (const suffix of ['', '-wal', '-shm']) {
        copyFileSync(writer + suffix, path + suffix)
      }
    }
  }
}

async function interrupted(scene: RecoveryTestScene, profile: boolean, targetId: string) {
  const { fs, userDataPath, orcaHome, recoveryRoot } = scene
  const paths = { userDataPath, orcaHome, recoveryRoot }
  const operationId = 'operation'
  const buildId = targetId === 'official' ? '1.4.322' : '1.4.322-b1'
  scene.writeOrcaHome('settings.json', '{"locale":"zh"}')
  const store = seed(scene, profile)
  const snapshot = async () => {
    try {
      store.save('before')
      const point = accepted(await createAndVerifyRecoveryPoint(scene)).recoveryPoint
      store.save('later')
      return { ...point, verified: true }
    } finally {
      store.close()
    }
  }
  const recoveryPoint = await snapshot()
  const { id, manifestPath, inventoryHash: pointInventoryHash } = recoveryPoint
  const manifest = await readManifest(fs, manifestPath)
  if (!manifest) {
    throw new Error('Missing recovery point')
  }
  const suspensionSemantics = { kind: 'sentinel-v1' as const, buildId }
  const pre = accepted(
    await precheckAndSuspend({
      ...scene,
      operationId,
      ownershipResolved: true,
      writersStopped: true,
      suspensionSemantics
    })
  )
  const { token } = pre.suspension
  const differences = [{ path: 'record', kind: 'business', at: 1, delta: 'changed' }]
  const hash = differencesHash(differences)
  const seal = accepted(
    await sealLatestData({ ...scene, recoveryPoint, differenceHash: hash })
  ).seal
  const plan = { differences, differencesHash: hash, verdict: 'require_confirmation' as const }
  const decision = {
    explicit: true,
    snapshotId: id,
    targetVersion: buildId,
    sealId: seal.id,
    differencesHash: hash
  }
  // The wire confirmation carries an ISO timestamp, including on a cold retry.
  const confirmation: Confirmation = JSON.parse(
    JSON.stringify({
      ...decision,
      targetBuildId: buildId,
      recoveryPointId: id,
      acknowledgedAt: '2026-12-26T00:00:00.000Z'
    })
  )
  const target = {
    buildId,
    noReplayGuarantee: true,
    featureSet: ['sqlite'],
    schemaVersions: [1],
    ...(targetId === 'official'
      ? { publicCopyAdmission: { buildId, snapshotId: id, inventoryHash: pointInventoryHash } }
      : { suspensionSemantics })
  }
  const args = {
    ...plan,
    operationId,
    paths,
    target,
    suspensionToken: token,
    recoveryPointId: id,
    manifestPath,
    pointInventoryHash,
    sealId: seal.id,
    seal,
    inventoryHash: seal.inventoryHash,
    confirmation,
    restartPermission: 'declared' as const,
    verifiedCopy: true,
    writersStopped: true,
    noPendingReplay: true,
    newestRecordAt: 1,
    snapshotIdentityDomains: []
  }
  const capture = {
    operationId,
    targetId,
    selection: 'snapshot' as const,
    recoveryPoint,
    seal,
    paths
  }
  const result = await captureBusinessExpectation({ ...capture, ...paths, fs })
  if (!result.ok) {
    throw new Error(result.detail)
  }
  const binding = {
    ...capture,
    session: 'session',
    target: {
      id: targetId,
      version: buildId,
      kind: targetId === 'official' ? 'officialBaseline' : 'verifiedFork',
      verified: true
    }
  }
  const intent = {
    ...binding,
    expectation: result.expectation,
    restoreArgs: args,
    expectedHash: inventoryHash(restoreTargets(manifest))
  }
  const state = {
    ...binding,
    schemaVersion: 1,
    step: 'restoring',
    result: 'in-progress',
    attempts: { switch: 0 },
    compatibility: plan,
    confirmation: { ...decision, targetId, required: true, differences },
    suspension: { ...pre.suspension, preflight: pre.preflight },
    intent
  }
  const intentDigest = sha256(serialize(intent))
  accepted(
    await markRecoveryWrite({
      ...scene,
      operationId,
      token,
      expectedBuildId: buildId,
      intentDigest
    })
  )
  const parent = join(recoveryRoot, 'recovery-state.json')
  await fs.replace(parent, serialize(state))
  const input = {
    ...scene,
    ...args,
    token,
    targetId,
    intentDigest,
    recoveryPoint,
    sealInventoryHash: seal.inventoryHash
  }
  accepted(await restoreWithConfirmation(input))
  return {
    input,
    state,
    parent,
    live: store.path,
    receipt: restoreTransactionPath(recoveryRoot, id),
    keys: restoreTargets(manifest).map(entryKey).sort()
  }
}

for (const [kind, targetId] of [
  ['bot', 'official'],
  ['bot', 'previousFork'],
  ['profile', 'previousFork']
]) {
  it(`only acknowledges the committed ${kind} restore for ${targetId} under the original interrupted intent`, async () => {
    const scene = createRecoveryTestScene()
    try {
      const { input, state, parent, receipt, live, keys } = await interrupted(
        scene,
        kind === 'profile',
        targetId
      )
      const bytes = readFileSync(receipt)
      const committed = JSON.parse(bytes.toString())
      expect(committed).toMatchObject({
        phase: 'committed',
        completed: keys,
        progressHash: state.intent.expectedHash
      })
      const denied = async (): Promise<never> => {
        throw new Error('Mutation during receipt verification')
      }
      const readonly: RecoveryFs = {
        ...scene.fs,
        replace: denied,
        publish: denied,
        writeNew: denied,
        remove: denied,
        mkdirp: denied,
        snapshotSqlite: denied
      }
      const retry = { ...input, fs: readonly }
      const prepared = serialize({ ...state, step: 'prepared' })
      expect(await restoreWithConfirmation(retry)).toMatchObject({
        ok: false,
        reason: 'state_changed'
      })
      for (let retryNumber = 0; retryNumber < 2; retryNumber++) {
        expect(await verifyCommittedRestore(retry)).toMatchObject({ ok: true, restoredFiles: 0 })
        await expect(readonly.replace(parent, prepared)).rejects.toThrow()
      }
      const after = readFileSync(receipt)
      expect(after.length).toBe(bytes.length)
      expect(after.equals(bytes)).toBe(true)
      const journal = readFileSync(parent)
      const expected = Buffer.from(serialize(state))
      expect(journal.length).toBe(expected.length)
      expect(journal.equals(expected)).toBe(true)
      for (const change of [
        { operationId: 'wrong' },
        { token: 'wrong' },
        { targetId: 'wrong' },
        { intentDigest: '0'.repeat(64) },
        { differences: [] },
        { confirmation: undefined },
        { confirmation: { ...input.confirmation, acknowledgedAt: 1 } },
        { seal: undefined },
        { seal: { ...input.seal, differenceHash: '0'.repeat(64) } },
        { recoveryPoint: { ...input.recoveryPoint, inventoryHash: '0'.repeat(64) } },
        { writersStopped: false },
        { noPendingReplay: false },
        { verifiedCopy: false }
      ]) {
        expect((await verifyCommittedRestore({ ...retry, ...change })).ok).toBe(false)
      }
      for (const change of [
        { phase: 'writing' },
        { total: 0 },
        { completed: [...keys, null] },
        { completed: [keys[0], keys[0]] },
        { progressHash: '0'.repeat(64) },
        { targetBuildId: 'other' }
      ]) {
        writeFileSync(receipt, serialize({ ...committed, ...change }))
        expect((await verifyCommittedRestore(retry)).ok).toBe(false)
      }
      writeFileSync(receipt, bytes)
      for (const file of [
        parent,
        receipt,
        input.recoveryPoint.manifestPath,
        input.seal.manifestPath,
        live
      ]) {
        const original = readFileSync(file)
        writeFileSync(file, 'invalid')
        expect((await verifyCommittedRestore(retry)).ok).toBe(false)
        writeFileSync(file, original)
      }
      const replaced = { ...state.intent, expectedHash: '0'.repeat(64) }
      writeFileSync(parent, serialize({ ...state, intent: replaced }))
      expect(
        (await verifyCommittedRestore({ ...retry, intentDigest: sha256(serialize(replaced)) })).ok
      ).toBe(false)
      writeFileSync(parent, serialize(state))
      scene.writeOrcaHome('settings.json', '{}')
      expect((await verifyCommittedRestore(retry)).ok).toBe(false)
      scene.writeOrcaHome('settings.json', '{"locale":"zh"}')
      writeFileSync(`${live}-wal`, 'unexpected')
      expect((await verifyCommittedRestore(retry)).ok).toBe(false)
      await scene.fs.remove(`${live}-wal`)
      expect((await verifyCommittedRestore(retry)).ok).toBe(true)
      expect(await verifySeal(scene.fs, scene.recoveryRoot, input.seal)).toBeNull()
      await scene.fs.replace(parent, prepared)
      expect((await verifyCommittedRestore(retry)).ok).toBe(false)
    } finally {
      scene.cleanup()
    }
  })
}
