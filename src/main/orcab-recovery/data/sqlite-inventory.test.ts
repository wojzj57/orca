import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { BotItemsStore } from '../../bots/items/bot-items-store'
import { createRecoveryTestScene, type RecoveryTestScene } from './data-recovery.test-fixture'
import {
  collectInventory,
  createAndVerifyRecoveryPoint,
  sealLatestData,
  differencesHash
} from './index'

let scene: RecoveryTestScene
afterEach(() => scene.cleanup())

it('refuses to publish orphaned or conflicting sidecars across profiles, directories and roots', async () => {
  scene = createRecoveryTestScene()
  const primary = 'profiles/a/bot-items.sqlite'
  mkdirSync(join(scene.userDataPath, 'profiles/a'), { recursive: true })
  BotItemsStore.open(join(scene.userDataPath, primary)).dispose()
  const point = await createAndVerifyRecoveryPoint(scene)
  if (!point.ok) {
    throw new Error(point.detail)
  }
  const input = { ...scene, extraRoots: [scene.attachmentRoot] }
  for (const [root, name] of [
    [scene.userDataPath, 'profiles/b/bot-items.sqlite-wal'],
    [scene.userDataPath, 'bot-items.sqlite-shm'],
    [scene.orcaHome, `${primary}-journal`],
    [scene.attachmentRoot, `${primary}-wal`]
  ]) {
    const path = join(root, name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, 'orphan')
    expect(await createAndVerifyRecoveryPoint(input)).toMatchObject({
      ok: false,
      reason: 'copy_unverifiable'
    })
    const seal = await sealLatestData({
      ...input,
      recoveryPoint: point.recoveryPoint,
      differenceHash: differencesHash([])
    })
    expect(seal.ok).toBe(false)
    await scene.fs.remove(path)
  }
  scene.writeUserData(`${primary}-wal`, '')
  scene.writeUserData(`${primary}-shm`, '')
  expect((await collectInventory(input, scene.fs)).ok).toBe(true)
  scene.writeUserData(`${primary}-journal`, '')
  expect((await collectInventory(input, scene.fs)).ok).toBe(false)
})

it('checks paths but never reads excluded contents, while retaining similarly named business files', async () => {
  scene = createRecoveryTestScene()
  const excluded = [
    'Cache/cache.db',
    'connector-host-key.json',
    'Network/Cookies',
    'Partitions/one/Network/Cookies-journal',
    'profiles/a/orca-github-cache.db-wal',
    'profiles/a/orca-e2ee-keypair.json',
    'ai-vault/session-search.sqlite',
    'ai-vault/session-search.sqlite-shm',
    'ai-vault/session-parse-cache.v7.sqlite-journal'
  ]
  for (const name of excluded) {
    scene.writeUserData(name, 'private')
  }
  scene.writeOrcaHome('bot-tool-credentials/bot.json', 'private')
  scene.writeUserData('chat/connector-host-key.json.notes', 'kept')
  scene.writeUserData('bots/cache-notes.txt', 'kept')
  const blocked = new Set(excluded.map((name) => join(scene.userDataPath, name)))
  blocked.add(join(scene.orcaHome, 'bot-tool-credentials/bot.json'))
  const fs = {
    ...scene.fs,
    async readFile(path: string) {
      if (blocked.has(path)) {
        throw new Error('Unexpected private read')
      }
      return scene.fs.readFile(path)
    }
  }
  const inventory = await collectInventory(scene, fs)
  if (!inventory.ok) {
    throw new Error(inventory.detail)
  }
  expect(inventory.preflight.excluded).toHaveLength(10)
  expect(inventory.preflight.inventory.map((entry) => entry.relativePath)).toEqual([
    'bots/cache-notes.txt',
    'chat/connector-host-key.json.notes'
  ])
  const malformed = {
    ...fs,
    readdir: async () => ['../Cache/cache.db']
  }
  expect(await collectInventory(scene, malformed)).toMatchObject({
    ok: false,
    reason: 'unsafe_path'
  })
})
