import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { BotItemsStore } from '../../bots/items/bot-items-store'
import { openJournalDomainDatabase } from '../../native-chat/agent-session-journal/database/journal-domain-database'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import Database from '../../sqlite/sync-database'
import { createRecoveryTestScene, type RecoveryTestScene } from './data-recovery.test-fixture'
import { createAndVerifyRecoveryPoint, differencesHash, sealLatestData, verifySeal } from './index'
import { captureBusinessExpectation, verifyAfterRestart } from './restart-verification'
import { createSuspensionHandle } from './suspension'

let scene: RecoveryTestScene
afterEach(() => scene.cleanup())

const base = {
  operationId: 'operation-a',
  targetId: 'previousFork',
  businessChecks: [{ name: 'installer', passed: true }],
  suspension: createSuspensionHandle({ token: 'held' })
}

async function point() {
  const result = await createAndVerifyRecoveryPoint({
    ...scene,
    extraRoots: [scene.attachmentRoot]
  })
  if (!result.ok) {
    throw new Error(result.detail)
  }
  return {
    ...scene,
    ...base,
    extraRoots: [scene.attachmentRoot],
    recoveryPoint: result.recoveryPoint
  }
}

async function captured(input: Parameters<typeof captureBusinessExpectation>[0]) {
  const result = await captureBusinessExpectation(input)
  if (!result.ok) {
    throw new Error(result.detail)
  }
  return JSON.parse(JSON.stringify(result.expectation))
}

async function check(input: Parameters<typeof verifyAfterRestart>[0], passed: boolean) {
  const result = await verifyAfterRestart(input)
  expect(
    result.checks.filter((item) => item.name === 'live-business-state').map((item) => item.passed)
  ).toEqual([passed])
  expect(result.verdict).toBe(passed ? 'consistent' : 'inconsistent')
  if (!passed) {
    expect(result.disposition).toBeUndefined()
  }
}

it('checks immutable selected files against fresh live values on every attempt, including retries', async () => {
  scene = createRecoveryTestScene()
  const original = { threads: [{ uid: 'one', text: 'private text' }], lastOpenedAt: 10 }
  scene.writeUserData('orca-data.json', JSON.stringify(original))
  scene.writeOrcaHome('settings.json', '{"theme":"light","filters":{"group":"retained"}}')
  scene.writeAttachment('files/body.bin', 'before')
  const input = await point()
  const recent = { ...original, threads: [{ uid: 'one', text: 'newer message' }] }
  scene.writeUserData('orca-data.json', JSON.stringify(recent))
  const sealed = await sealLatestData({ ...input, differenceHash: differencesHash([]) })
  if (!sealed.ok) {
    throw new Error(sealed.detail)
  }
  const latest = { ...input, seal: sealed.seal, selection: 'latest' as const }
  const snapshot = { ...latest, selection: 'snapshot' as const }
  const newer = { ...latest, expectation: await captured(latest) }
  const older = { ...snapshot, expectation: await captured(snapshot) }
  expect(JSON.stringify(older.expectation)).not.toContain('private text')
  await check(newer, true)
  await check(older, false)
  scene.writeUserData(
    'orca-data.json',
    JSON.stringify({ ...original, lastOpenedAt: 20, newPanel: true })
  )
  await check(older, true)
  await check(newer, false)
  scene.writeUserData('orca-data.json', '{"threads":[{"uid":"one"}],"lastOpenedAt":20}')
  await check(older, false)
  scene.writeUserData('orca-data.json', JSON.stringify(original))
  scene.writeOrcaHome('settings.json', '{"theme":"light","filters":{}}')
  await check(older, false)
  scene.writeOrcaHome('settings.json', '{"filters":{"group":"retained"},"theme":"light"}')
  await check(older, true)
  scene.writeAttachment('files/body.bin', 'absent')
  await check(older, false)
  expect(await verifySeal(scene.fs, scene.recoveryRoot, sealed.seal)).toBeNull()
})

it('rejects missing, stale, retargeted or caller-supplied live evidence', async () => {
  scene = createRecoveryTestScene()
  scene.writeUserData('orca-data.json', '{"saved":"value"}')
  const input = { ...(await point()), targetId: 'currentFork', selection: 'snapshot' as const }
  const expectation = await captured(input)
  const bound = { ...input, expectation }
  await check(bound, true)
  await check(input, false)
  await check({ ...bound, expectation: { ...expectation, digest: 'invalid' } }, false)
  await check({ ...bound, targetId: 'official' }, false)
  await check({ ...bound, operationId: 'other' }, false)
  await check({ ...bound, selection: 'latest' }, false)
  await check({ ...bound, businessChecks: [{ name: 'live-business-state', passed: true }] }, false)
  expect((await captureBusinessExpectation({ ...input, selection: 'latest' })).ok).toBe(false)
  scene.writeOrcaHome('settings.json', '{')
  expect((await captureBusinessExpectation({ ...(await point()), selection: 'snapshot' })).ok).toBe(
    false
  )
})

it('checks retained profile, Bot and journal content across WAL checkpoints and physical rewrites', async () => {
  scene = createRecoveryTestScene()
  const dir = join(scene.userDataPath, 'profiles', 'second')
  mkdirSync(dir, { recursive: true })
  const profile = (id: string, text: string) => {
    const directory = join(scene.userDataPath, 'profiles', id)
    mkdirSync(directory, { recursive: true })
    const { db } = openProfileStateDatabase(join(directory, 'profile-state.db'), id)
    try {
      importProfileStateJson(db, JSON.stringify({ workspace: { notes: [text] } }))
    } finally {
      db.close()
    }
  }
  profile('first', 'kept')
  profile('second', 'also kept')
  const bot = join(dir, 'bot-items.sqlite')
  const items = BotItemsStore.open(bot)
  try {
    items.add(
      {
        ownerBotId: 'b',
        chatId: 'c',
        source: { kind: 'home', title: null },
        title: 'saved title',
        status: 'working',
        links: []
      },
      { kind: 'bot', botId: 'b', chatId: 'c' }
    )
  } finally {
    items.dispose()
  }
  const journal = join(dir, 'agent-session-domain.db')
  const writer = join(scene.root, 'writer.db')
  const { db } = openJournalDomainDatabase(writer)
  try {
    db.prepare('INSERT INTO agent_session_records(session_id,record_json) VALUES (?,?)').run(
      's',
      JSON.stringify({ label: 'Retained', updatedAt: 1 })
    )
    db.exec(
      "INSERT INTO journal_items(session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,payload_json) VALUES ('s','e','item',1,1,1,1,1,'{\"body\":\"saved\"}')"
    )
    for (const suffix of ['', '-wal']) {
      copyFileSync(writer + suffix, journal + suffix)
    }
  } finally {
    db.close()
  }
  const input = { ...(await point()), selection: 'snapshot' as const }
  const bound = { ...input, expectation: await captured(input) }
  const wal = readFileSync(`${journal}-wal`)
  expect(wal.length).toBeGreaterThan(32)
  await check(bound, true)
  const after = readFileSync(`${journal}-wal`)
  expect(after.length).toBe(wal.length)
  expect(after.equals(wal)).toBe(true)
  const change = (path: string, sql: string) => {
    const live = new Database(path, { fileMustExist: true })
    try {
      live.exec(sql)
    } finally {
      live.close()
    }
  }
  change(journal, 'PRAGMA wal_checkpoint(TRUNCATE)')
  change(
    journal,
    `UPDATE agent_session_records SET record_json='{"updatedAt":2,"label":"Retained"}'`
  )
  change(bot, 'UPDATE items SET updated_at=updated_at+1')
  profile('second', 'also kept')
  await check(bound, true)
  profile('second', 'wrong')
  await check(bound, false)
  profile('second', 'also kept')
  change(bot, "UPDATE items SET title='replaced'")
  await check(bound, false)
  change(bot, "UPDATE items SET title='saved title'")
  await check(bound, true)
  change(journal, "UPDATE journal_items SET payload_json='{}'")
  await check(bound, false)
  writeFileSync(journal, 'damaged')
  await check(bound, false)
})
