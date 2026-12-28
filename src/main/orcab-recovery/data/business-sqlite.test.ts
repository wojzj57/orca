import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { BotItemsStore } from '../../bots/items/bot-items-store'
import { BotWorkStore } from '../../bots/work/bot-work-store'
import { openJournalDomainDatabase } from '../../native-chat/agent-session-journal/database/journal-domain-database'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import Database from '../../sqlite/sync-database'
import { readAuthoritativeLayout } from './authoritative-layout'
import { createRecoveryTestScene, type RecoveryTestScene } from './data-recovery.test-fixture'
import {
  collectOfflineReplayEvidence,
  createAndVerifyRecoveryPoint,
  differencesHash,
  restoreWithConfirmation,
  sealLatestData,
  verifySeal
} from './index'
import { copyPath, entryKey } from './recovery-manifest'

let scene: RecoveryTestScene
afterEach(() => scene.cleanup())

function profile(id: string, status = 'completed'): string {
  const dir = join(scene.userDataPath, 'profiles', id)
  mkdirSync(dir, { recursive: true })
  const { db } = openProfileStateDatabase(join(dir, 'profile-state.db'), id)
  try {
    importProfileStateJson(db, JSON.stringify({ automationRuns: [{ id: 'run', status }] }))
  } finally {
    db.close()
  }
  return dir
}

async function evidence() {
  return collectOfflineReplayEvidence(await readAuthoritativeLayout(scene), scene.fs)
}

const actor = { kind: 'bot', botId: 'bot', chatId: 'chat' } as const

function addItem(store: BotItemsStore): string {
  return store.add(
    {
      ownerBotId: actor.botId,
      chatId: actor.chatId,
      source: { kind: 'home', title: null },
      title: 'Example',
      status: 'working',
      links: []
    },
    actor
  ).uid
}

it('restores a closed empty Bot store and a committed WAL item alongside profile and chat snapshots', async () => {
  scene = createRecoveryTestScene()
  const dir = profile('one')
  const empty = join(scene.userDataPath, 'bot-items.sqlite')
  BotItemsStore.open(empty).dispose()
  BotWorkStore.open(join(dir, 'bot-work.sqlite')).dispose()
  openJournalDomainDatabase(join(dir, 'agent-session-domain.db')).db.close()
  const path = join(dir, 'bot-items.sqlite')
  const original = join(scene.root, 'writer.sqlite')
  const writer = BotItemsStore.open(original)
  let uid: string
  try {
    uid = addItem(writer)
    writer.close(uid, 'done', 'Finished', actor)
    copyFileSync(original, path)
    copyFileSync(`${original}-wal`, `${path}-wal`)
  } finally {
    writer.dispose()
  }
  const before = [readFileSync(path), readFileSync(`${path}-wal`)]
  expect(before[1].length).toBeGreaterThan(32)
  expect((await evidence()).noPendingReplay).toBe(true)
  const point = await createAndVerifyRecoveryPoint(scene)
  if (!point.ok) {
    throw new Error(point.detail)
  }
  expect([readFileSync(path), readFileSync(`${path}-wal`)]).toEqual(before)
  expect(readdirSync(dir)).not.toContain('bot-items.sqlite-shm')
  const restoredKey = entryKey({
    root: 'userData',
    rootIndex: 0,
    relativePath: 'profiles/one/bot-items.sqlite'
  })
  const copy = copyPath(scene.recoveryRoot, point.recoveryPoint.id, restoredKey)
  const db = new Database(copy, { readonly: true })
  try {
    expect(db.pragma('user_version', { simple: true })).toBe(8)
    expect(db.prepare('SELECT status FROM items WHERE uid=?').get(uid)?.status).toBe('done')
  } finally {
    db.close()
  }
  const changed = BotItemsStore.open(path)
  try {
    addItem(changed)
  } finally {
    changed.dispose()
  }
  const differenceHash = differencesHash([])
  const sealed = await sealLatestData({
    ...scene,
    recoveryPoint: point.recoveryPoint,
    differenceHash
  })
  if (!sealed.ok) {
    throw new Error(sealed.detail)
  }
  expect(await verifySeal(scene.fs, scene.recoveryRoot, sealed.seal)).toBeNull()
  const result = await restoreWithConfirmation({
    ...scene,
    recoveryPoint: point.recoveryPoint,
    target: {
      buildId: 'test',
      schemaVersions: [3],
      featureSet: ['bots', 'chat'],
      suspensionSemantics: { buildId: 'test', kind: 'sentinel-v1' },
      noReplayGuarantee: true
    },
    verdict: 'require_confirmation',
    restartPermission: 'declared',
    differences: [],
    newestRecordAt: 2,
    snapshotIdentityDomains: ['local'],
    noPendingReplay: (await evidence()).noPendingReplay,
    confirmation: {
      explicit: true,
      targetBuildId: 'test',
      recoveryPointId: point.recoveryPoint.id,
      differencesHash: differenceHash,
      sealId: sealed.seal.id,
      acknowledgedAt: 1
    },
    verifiedCopy: true,
    writersStopped: true,
    inventoryHash: sealed.seal.inventoryHash,
    seal: sealed.seal
  })
  if (!result.ok) {
    throw new Error(result.detail)
  }
  const read = new Database(path, { readonly: true })
  try {
    expect(read.prepare('SELECT uid, status FROM items').all()).toEqual([{ uid, status: 'done' }])
  } finally {
    read.close()
  }
  expect((await evidence()).noPendingReplay).toBe(true)
})

it('blocks owed mail and unfinished automation in the last profile independently', async () => {
  scene = createRecoveryTestScene()
  profile('alpha')
  const dir = profile('omega')
  const path = join(dir, 'bot-items.sqlite')
  const store = BotItemsStore.open(path)
  try {
    store.ownerComment(addItem(store), 'Private comment', { kind: 'owner' })
  } finally {
    store.dispose()
  }
  const mail = await evidence()
  expect(mail.noPendingReplay).toBe(false)
  expect(mail.facts.map((fact) => fact.pending)).toEqual([false, true])
  expect(JSON.stringify(mail)).not.toContain('Private comment')
  const sent = BotItemsStore.open(path)
  try {
    sent.markMailSent(sent.owedMail(0).mails.flatMap((m) => m.changes.map(({ event }) => event.id)))
  } finally {
    sent.dispose()
  }
  expect((await evidence()).noPendingReplay).toBe(true)
  profile('omega', 'pending')
  expect((await evidence()).facts.map((fact) => fact.pending)).toEqual([true, false])
  expect(readdirSync(join(scene.recoveryRoot, 'evidence-staging'))).toEqual([])
})

it('rejects unknown schemas, damaged stores and orphaned replay sidecars without changing source bytes', async () => {
  scene = createRecoveryTestScene()
  const path = join(scene.userDataPath, 'bot-items.sqlite')
  BotItemsStore.open(path).dispose()
  const point = await createAndVerifyRecoveryPoint(scene)
  if (!point.ok) {
    throw new Error(point.detail)
  }
  const db = new Database(path)
  try {
    db.exec('DROP TABLE item_events')
  } finally {
    db.close()
  }
  const other = join(scene.root, 'unknown.db')
  const unknown = new Database(other)
  try {
    unknown.exec('CREATE TABLE other(id INTEGER PRIMARY KEY)')
  } finally {
    unknown.close()
  }
  for (const bytes of [readFileSync(path), readFileSync(other), Buffer.from('damaged')]) {
    writeFileSync(path, bytes)
    expect((await createAndVerifyRecoveryPoint(scene)).ok).toBe(false)
    expect(
      (
        await sealLatestData({
          ...scene,
          recoveryPoint: point.recoveryPoint,
          differenceHash: differencesHash([])
        })
      ).ok
    ).toBe(false)
    expect((await evidence()).noPendingReplay).toBe(false)
    const after = readFileSync(path)
    expect(after.length).toBe(bytes.length)
    expect(after.equals(bytes)).toBe(true)
  }
  await scene.fs.remove(path)
  writeFileSync(`${path}-wal`, 'broken')
  expect((await evidence()).noPendingReplay).toBe(false)
})
