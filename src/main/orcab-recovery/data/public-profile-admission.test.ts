import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createDefaultLocalOrcaProfile } from '../../../shared/orca-profiles/orca-profiles'
import { BotItemsStore } from '../../bots/items/bot-items-store'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { hashProfileStatePayload } from '../../persistence/profile-state/documents/profile-state-document-validation'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import { readAuthoritativeLayout } from './authoritative-layout'
import { compatibilityFacts } from './compatibility-layout'
import { createRecoveryTestScene, type RecoveryTestScene } from './data-recovery.test-fixture'
import { collectInventory, createAndVerifyRecoveryPoint, evaluatePublicRestore } from './index'

let scene: RecoveryTestScene
afterEach(() => scene.cleanup())
const primary = 'local-default'
const baseline = {
  kind: 'officialBaseline',
  verified: true,
  version: '1.4.323',
  sha256: 'a'.repeat(64)
}

function index(ids: string[]) {
  scene.writeUserData(
    'orca-profile-index.json',
    JSON.stringify({
      schemaVersion: 1,
      activeProfileId: ids[0],
      profiles: ids.map((id) => ({ ...createDefaultLocalOrcaProfile(1), id }))
    })
  )
}

function seed(id: string, overrides: Record<string, unknown> = {}, retained = false) {
  const directory = join(scene.userDataPath, 'profiles', id)
  mkdirSync(directory, { recursive: true })
  const path = join(directory, 'profile-state.db')
  const writer = join(scene.root, `${id}.db`)
  const { db } = openProfileStateDatabase(writer, id)
  try {
    const raw = JSON.stringify({
      schemaVersion: 1,
      settings: { theme: 'dark' },
      chat: { message: 'hello' },
      automations: [],
      automationRuns: [],
      ...overrides
    })
    if (retained) {
      scene.writeUserData('orca-data.json', raw)
      scene.writeUserData(`profiles/${id}/orca-data.json`, raw)
    }
    importProfileStateJson(
      db,
      raw,
      retained ? { acceptedLegacyJsonHash: hashProfileStatePayload(raw) } : {}
    )
    for (const suffix of ['', '-wal', '-shm']) {
      copyFileSync(writer + suffix, path + suffix)
    }
  } finally {
    db.close()
  }
  return path
}

async function paired() {
  const result = await createAndVerifyRecoveryPoint(scene)
  if (!result.ok) {
    throw new Error(result.detail)
  }
  const inventory = await collectInventory(scene, scene.fs)
  if (!inventory.ok) {
    throw new Error(inventory.detail)
  }
  const facts = await compatibilityFacts(
    await readAuthoritativeLayout(scene),
    scene.fs,
    inventory.preflight.inventory
  )
  const recoveryPoint = { ...result.recoveryPoint, verified: true }
  const profileAdmission = {
    buildId: baseline.version,
    packageSha256: baseline.sha256,
    snapshotId: recoveryPoint.id,
    inventoryHash: recoveryPoint.inventoryHash,
    schemaVersion: facts.schemaVersion,
    profileIds: facts.profileIds,
    identityDomains: facts.identityDomains,
    selection: 'latest'
  }
  return {
    ...scene,
    recoveryPoint,
    profileAdmission,
    verifiedBaseline: baseline,
    installRoot: join(scene.root, 'unused'),
    verifiedCopy: true,
    snapshotCompatible: true,
    now: 100,
    installer: {
      ownershipResolved: true,
      uninstallerResolved: true,
      pathsOwned: true,
      writersStopped: true,
      earlyLaunchBlocked: true
    }
  }
}

for (const retained of [true, false]) {
  it(`requires exact pairing and keeps the original WAL untouched with retained JSON = ${retained}`, async () => {
    scene = createRecoveryTestScene()
    index([primary])
    const path = seed(primary, {}, retained)
    const before = ['', '-wal', '-shm'].map((suffix) => readFileSync(path + suffix))
    expect(before[1].length).toBeGreaterThan(32)
    const input = await paired()
    expect(input.profileAdmission.schemaVersion).toBe(3)
    expect((await evaluatePublicRestore(input)).verdict).toBe('admit')
    const proof = input.profileAdmission
    for (const change of [
      { profileAdmission: undefined },
      { profileAdmission: { ...proof, packageSha256: 'b'.repeat(64) } },
      { profileAdmission: { ...proof, snapshotId: 'another' } },
      { profileAdmission: { ...proof, inventoryHash: 'b'.repeat(64) } },
      { profileAdmission: { ...proof, schemaVersion: 1 } },
      { profileAdmission: { ...proof, profileIds: [] } },
      { profileAdmission: { ...proof, identityDomains: [] } },
      { profileAdmission: { ...proof, selection: 'unknown' } },
      {
        profileAdmission: { ...proof, buildId: '1.4.322' },
        verifiedBaseline: { ...baseline, version: '1.4.322' }
      },
      {
        profileAdmission: { ...proof, buildId: '1.4.321' },
        verifiedBaseline: { ...baseline, version: '1.4.321' }
      },
      { verifiedCopy: false },
      { snapshotCompatible: false },
      { installer: { ...input.installer, writersStopped: false } },
      { installer: { ...input.installer, earlyLaunchBlocked: false } }
    ]) {
      expect((await evaluatePublicRestore({ ...input, ...change })).verdict).toBe('refuse')
    }
    expect(['', '-wal', '-shm'].map((suffix) => readFileSync(path + suffix))).toEqual(before)
    if (retained) {
      scene.writeUserData(`profiles/${primary}/orca-data.json`, '{"schemaVersion":1,"settings":{}}')
      expect((await evaluatePublicRestore(input)).verdict).toBe('refuse')
    }
    writeFileSync(path, 'damaged')
    expect((await evaluatePublicRestore(input)).verdict).toBe('refuse')
  })
}

it('covers all indexed profiles and blocks a newly owed Bot event in the inactive profile', async () => {
  scene = createRecoveryTestScene()
  index([primary, 'second'])
  seed(primary)
  seed('second')
  const input = await paired()
  expect((await evaluatePublicRestore(input)).verdict).toBe('admit')
  const store = BotItemsStore.open(
    join(scene.userDataPath, 'profiles', 'second', 'bot-items.sqlite')
  )
  try {
    const { uid } = store.add(
      {
        ownerBotId: 'b',
        chatId: 'c',
        title: 'retained',
        source: { kind: 'home', title: null },
        status: 'working',
        links: []
      },
      { kind: 'bot', botId: 'b', chatId: 'c' }
    )
    store.ownerComment(uid, 'pending', { kind: 'owner' })
  } finally {
    store.dispose()
  }
  const decision = await evaluatePublicRestore(input)
  expect(decision.verdict).toBe('refuse')
  expect(decision.facts.findings.owedBotMail).toBe(true)
})

it('rejects unrepresented inactive profiles even when the index itself was paired', async () => {
  scene = createRecoveryTestScene()
  index([primary, 'omitted'])
  seed(primary)
  const input = await paired()
  expect((await evaluatePublicRestore(input)).verdict).toBe('refuse')
})

it('uses all authoritative SQLite schedules and active runs, including a one-time wait', async () => {
  scene = createRecoveryTestScene()
  index([primary, 'second'])
  seed(primary)
  seed('second', {
    automations: [{ enabled: true, once: { by: 99 }, createdAt: 1, nextRunAt: 9999 }],
    automationRuns: [{ id: 'p', status: 'pending' }]
  })
  const input = await paired()
  const decision = await evaluatePublicRestore(input)
  expect(decision.verdict).toBe('refuse')
  expect(decision.facts.findings).toMatchObject({
    overdueScheduledAutomations: true,
    pendingAutomationRuns: true
  })
})

it('does not treat a valid SQLite container as evidence for an unrelated owner or unknown payload version', async () => {
  scene = createRecoveryTestScene()
  index([primary])
  seed(primary, { profileId: 'another' })
  expect((await evaluatePublicRestore(await paired())).verdict).toBe('refuse')
  seed(primary, { schemaVersion: 777 })
  expect((await evaluatePublicRestore(await paired())).verdict).toBe('refuse')
})

it('admits paired legacy profile JSON with no root file, but not a missing SQLite authority', async () => {
  scene = createRecoveryTestScene()
  index([primary])
  scene.writeUserData(`profiles/${primary}/orca-data.json`, '{"settings":{},"automationRuns":[]}')
  const input = await paired()
  expect((await evaluatePublicRestore(input)).verdict).toBe('admit')
  scene.writeUserData(`profiles/${primary}/profile-state.db.authority`, 'sqlite')
  expect((await evaluatePublicRestore(input)).verdict).toBe('refuse')
})

it('accepts the implicit default only, and refuses missing or changed paired evidence', async () => {
  scene = createRecoveryTestScene()
  seed(primary)
  const input = await paired()
  expect((await evaluatePublicRestore(input)).verdict).toBe('admit')
  const alternate = { ...input, selection: 'snapshot' }
  expect((await evaluatePublicRestore(alternate)).verdict).toBe('refuse')
  const manifest = readFileSync(input.recoveryPoint.manifestPath)
  writeFileSync(input.recoveryPoint.manifestPath, '{}')
  expect((await evaluatePublicRestore(input)).verdict).toBe('refuse')
  writeFileSync(input.recoveryPoint.manifestPath, manifest)
  seed(primary, { chat: { message: 'newer' } })
  expect((await evaluatePublicRestore(input)).verdict).toBe('refuse')
})

it('requires ownership agreement between the active database and the retained index', async () => {
  scene = createRecoveryTestScene()
  scene.writeUserData(
    'orca-profile-index.json',
    JSON.stringify({
      schemaVersion: 1,
      activeProfileId: primary,
      profiles: [{ ...createDefaultLocalOrcaProfile(1), userId: 'owner' }]
    })
  )
  seed(primary, { userId: 'other' })
  expect((await evaluatePublicRestore(await paired())).verdict).toBe('refuse')
})

it('refuses a pending per-profile connector outbox and unreadable queue probes', async () => {
  scene = createRecoveryTestScene()
  index([primary])
  seed(primary)
  const input = await paired()
  const fs = {
    ...scene.fs,
    async lstat(path: string) {
      if (path.endsWith('connector-turn-outbox.json')) {
        throw new Error('unreadable')
      }
      return scene.fs.lstat(path)
    }
  }
  expect((await evaluatePublicRestore({ ...input, fs })).verdict).toBe('refuse')
  scene.writeUserData(`profiles/${primary}/connector-turn-outbox.json`, '{"pending":[1]}')
  const result = await evaluatePublicRestore(input)
  expect(result.verdict).toBe('refuse')
  expect(result.facts.findings.connectorOutbox).toBe(true)
})
