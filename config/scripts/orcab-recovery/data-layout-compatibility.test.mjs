import { build } from 'esbuild'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDefaultLocalOrcaProfile } from '../../../src/shared/orca-profiles/orca-profiles.ts'
import { copyLegacyStateToProfile } from '../../../src/main/orca-profiles/storage/profile-legacy-state-import.ts'
import {
  createRecoveryTestScene,
  seedProfileDatabase
} from '../../../src/main/orcab-recovery/data/data-recovery.test-fixture.ts'
import { BotItemsStore } from '../../../src/main/bots/items/bot-items-store.ts'
import {
  createAndVerifyRecoveryPoint,
  evaluateCompatibility,
  sealLatestData,
  verifySeal
} from '../../../src/main/orcab-recovery/data/index.ts'
import { createOrcabDataAdapter } from './data-bridge.mjs'
import * as workerPaths from '../../../src/main/worker-threads/worker-thread-entry-path.ts'
import { observeWorkerThreads } from '../../../src/main/worker-threads/worker-thread-spawn.ts'
import { openProfileStateDatabase } from '../../../src/main/persistence/profile-state/database/profile-state-database.ts'
import { importProfileStateJson } from '../../../src/main/persistence/profile-state/documents/profile-state-documents.ts'
import { hashProfileStatePayload } from '../../../src/main/persistence/profile-state/documents/profile-state-document-validation.ts'

let scene
let adapter
beforeEach(() => {
  scene = createRecoveryTestScene()
  adapter = createOrcabDataAdapter()
})
afterEach(() => {
  observeWorkerThreads(undefined)
  vi.restoreAllMocks()
  scene.cleanup()
})

async function realBackupWorker() {
  const outfile = join(scene.root, 'profile-state-backup-worker-entry.js')
  await build({
    entryPoints: [
      resolve('src/main/persistence/profile-state/backup/profile-state-backup-worker-entry.ts')
    ],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent'
  })
  vi.spyOn(workerPaths, 'resolveWorkerThreadEntryPath').mockReturnValue(outfile)
  let workers = 0
  observeWorkerThreads({
    beforeSpawn() {},
    spawned(_worker, role) {
      if (role === 'orca-profile-state-backup') {
        workers++
      }
    }
  })
  return () => workers
}

const state = {
  chat: { message: 'retained' },
  settings: { locale: 'zh' },
  automations: [],
  automationRuns: []
}
const legacy = 'orca-data.json'
const nested = 'profiles/local-default/orca-data.json'
const index = 'orca-profile-index.json'
function prepare(value = state) {
  scene.writeUserData(legacy, JSON.stringify(value))
  copyLegacyStateToProfile(scene.userDataPath, 'local-default')
  scene.writeUserData(
    index,
    JSON.stringify({
      schemaVersion: 1,
      activeProfileId: 'local-default',
      profiles: [createDefaultLocalOrcaProfile(1)]
    })
  )
}
function bytes() {
  return [legacy, nested, index].map((name) => {
    const path = join(scene.userDataPath, name)
    return existsSync(path) ? readFileSync(path, 'utf8') : null
  })
}

async function paired(paths) {
  const live = await adapter.inspectLive({ paths })
  if (!live.ok) {
    throw new Error(live.detail)
  }
  const point = await createAndVerifyRecoveryPoint(paths)
  if (!point.ok) {
    throw new Error(point.detail)
  }
  const snapshot = await adapter.inspectCopy({ paths, recoveryPoint: point.recoveryPoint })
  if (!snapshot.ok) {
    throw new Error(snapshot.detail)
  }
  expect(snapshot.facts).toEqual(live.facts)
  return {
    paths,
    inventoryHash: live.inventoryHash,
    pairedFacts: snapshot.facts,
    recoveryPoint: point.recoveryPoint,
    verifiedCopy: true,
    target: { kind: 'verifiedFork', version: '1.4.322-b1', verified: true, launchVerified: true }
  }
}

it('pairs retained unversioned local-default data with its own fork and still requires confirmation after a change', async () => {
  prepare()
  const before = bytes()
  const input = await paired(scene)
  expect(await adapter.evaluateCompatibility(input)).toMatchObject({
    ok: true,
    verdict: 'reuse_latest'
  })
  expect(input.pairedFacts.schemaVersion).toBe(0)
  expect(bytes()).toEqual(before)
  scene.writeUserData(nested, JSON.stringify({ ...state, chat: { message: 'newer' } }))
  const latest = await adapter.inspectLive({ paths: scene })
  expect(
    await adapter.evaluateCompatibility({ ...input, inventoryHash: latest.inventoryHash })
  ).toMatchObject({ ok: true, verdict: 'require_confirmation' })
  expect(bytes()[0]).toEqual(before[0])
})

it.each([
  ['root only', nested],
  ['profile only', legacy]
])('uses the existing legacy source for %s', async (_, absent) => {
  prepare()
  rmSync(join(scene.userDataPath, absent))
  const before = bytes()
  const input = await paired(scene)
  expect(await adapter.evaluateCompatibility(input)).toMatchObject({
    ok: true,
    verdict: 'reuse_latest'
  })
  expect(bytes()).toEqual(before)
})

it.each([
  'unknown index',
  'unknown data',
  'unknown shape',
  'profile identity mismatch',
  'missing active source',
  'conflicting owner',
  'missing business data'
])('refuses %s before creating a point or changing any source', async (kind) => {
  prepare()
  if (kind === 'unknown index') {
    scene.writeUserData(
      index,
      JSON.stringify({ ...JSON.parse(scene.readUserData(index)), schemaVersion: 77 })
    )
  }
  if (kind === 'unknown data') {
    prepareNewVersion()
  }
  if (kind === 'unknown shape') {
    scene.writeUserData(nested, JSON.stringify({ unidentified: true }))
  }
  if (kind === 'profile identity mismatch') {
    scene.writeUserData(nested, JSON.stringify({ ...state, profileId: 'another' }))
  }
  if (kind === 'missing active source') {
    rmSync(join(scene.userDataPath, nested))
    scene.writeUserData(
      index,
      JSON.stringify({
        schemaVersion: 1,
        activeProfileId: 'other',
        profiles: [{ ...createDefaultLocalOrcaProfile(1), id: 'other' }]
      })
    )
  }
  if (kind === 'conflicting owner') {
    scene.writeUserData(legacy, JSON.stringify({ ...state, userId: 'owner-a' }))
    scene.writeUserData(nested, JSON.stringify({ ...state, userId: 'owner-b' }))
  }
  if (kind === 'missing business data') {
    for (const name of [legacy, nested]) {
      rmSync(join(scene.userDataPath, name))
    }
  }
  const before = bytes()
  const result = await adapter.inspectLive({ paths: scene })
  expect(result.ok).toBe(false)
  expect(bytes()).toEqual(before)
  expect(readdirSync(scene.recoveryRoot)).toEqual([])
})

function prepareNewVersion() {
  for (const name of [legacy, nested]) {
    scene.writeUserData(name, JSON.stringify({ ...state, schemaVersion: 99 }))
  }
}

it('retains the declared JSON schema and refuses paired identity drift', async () => {
  prepare({ ...state, schemaVersion: 1, userId: 'one' })
  const input = await paired(scene)
  expect(input.pairedFacts.schemaVersion).toBe(1)
  expect(await adapter.evaluateCompatibility(input)).toMatchObject({
    ok: true,
    verdict: 'reuse_latest'
  })
  for (const name of [legacy, nested]) {
    scene.writeUserData(name, JSON.stringify({ ...state, schemaVersion: 1, userId: 'two' }))
  }
  const next = await adapter.inspectLive({ paths: scene })
  expect(
    await adapter.evaluateCompatibility({ ...input, inventoryHash: next.inventoryHash })
  ).toMatchObject({ verdict: 'refuse', reason: 'identity_mismatch' })
})

it.each(['profile', 'worker', 'bot'])(
  'copies and seals an unchanged %s family at normal and 180-character recovery roots',
  async (kind) => {
    const workers = kind === 'worker' ? await realBackupWorker() : null
    const writer = kind !== 'bot' ? seedProfileDatabase(scene) : null
    if (!writer) {
      scene.writeUserData(legacy, JSON.stringify(state))
      BotItemsStore.open(join(scene.userDataPath, 'bot-items.sqlite')).dispose()
    }
    const file = join(
      scene.userDataPath,
      writer ? 'profiles/profile-a/profile-state.db' : 'bot-items.sqlite'
    )
    const family = () =>
      ['', '-wal', '-shm', '-journal'].map((s) =>
        existsSync(file + s) ? readFileSync(file + s) : null
      )
    const original = family()
    try {
      const long = join(scene.root, 'r'.repeat(179 - scene.root.length))
      mkdirSync(long)
      expect(long.length).toBe(180)
      for (const recoveryRoot of [scene.recoveryRoot, long]) {
        const paths = { ...scene, recoveryRoot }
        const before = workers?.()
        const { recoveryPoint, pairedFacts } = await paired(paths)
        expect(pairedFacts.schemaVersion).toBe(writer ? 3 : 0)
        if (workers) {
          expect(workers()).toBeGreaterThan(before)
        }
        const sealed = await sealLatestData({ ...paths, recoveryPoint, differenceHash: 'same' })
        if (!sealed.ok) {
          throw new Error(sealed.detail)
        }
        expect(await verifySeal(scene.fs, recoveryRoot, sealed.seal)).toBeNull()
        expect(family()).toEqual(original)
      }
    } finally {
      writer?.close()
    }
  }
)

it.runIf(process.platform === 'win32')(
  'refuses an over-budget recovery root without staging a database',
  async () => {
    seedProfileDatabase(scene).close()
    const root = join(scene.root, 'x'.repeat(180 - scene.root.length))
    const paths = { ...scene, recoveryRoot: root }
    const file = join(scene.userDataPath, 'profiles/profile-a/profile-state.db')
    const original = readFileSync(file)
    expect(await adapter.inspectLive({ paths })).toMatchObject({ ok: false, reason: 'unsafe_path' })
    expect(await createAndVerifyRecoveryPoint(paths)).toMatchObject({
      ok: false,
      reason: 'unsafe_path'
    })
    expect(existsSync(root)).toBe(false)
    expect(readFileSync(file)).toEqual(original)
  }
)

it('requires a matching SQLite acceptance marker for retained profile JSON', async () => {
  prepare()
  const file = join(scene.userDataPath, 'profiles/local-default/profile-state.db')
  const { db } = openProfileStateDatabase(file, 'local-default')
  try {
    const raw = scene.readUserData(nested)
    importProfileStateJson(db, raw, { acceptedLegacyJsonHash: hashProfileStatePayload(raw) })
    const input = await paired(scene)
    expect(input.pairedFacts.schemaVersion).toBe(3)
    scene.writeUserData(nested, JSON.stringify({ ...state, chat: 'unaccepted' }))
    const original = bytes()
    expect((await adapter.inspectLive({ paths: scene })).ok).toBe(false)
    expect(bytes()).toEqual(original)
  } finally {
    db.close()
  }
})

it('cannot use root JSON when local-default lost its SQLite authority', async () => {
  prepare()
  rmSync(join(scene.userDataPath, nested))
  scene.writeUserData('profiles/local-default/profile-state.db.authority', 'sqlite')
  const original = bytes()
  expect((await adapter.inspectLive({ paths: scene })).ok).toBe(false)
  expect(bytes()).toEqual(original)
  expect(readdirSync(scene.recoveryRoot)).toEqual([])
})

it('prefers supported profile data over its import source without ignoring ownership', async () => {
  prepare()
  scene.writeUserData(nested, JSON.stringify({ ...state, schemaVersion: 1 }))
  const current = await paired(scene)
  expect(current.pairedFacts.schemaVersion).toBe(1)
  expect(await adapter.evaluateCompatibility(current)).toMatchObject({ verdict: 'reuse_latest' })
  expect(
    (
      await adapter.evaluateCompatibility({
        ...current,
        target: { ...current.target, kind: 'officialBaseline' }
      })
    ).ok
  ).toBe(false)
  expect(
    (
      await adapter.evaluateCompatibility({
        ...current,
        pairedFacts: { ...current.pairedFacts, schemaVersion: 0 }
      })
    ).ok
  ).toBe(false)
})

it('does not infer one side of a rollback format comparison from the other', async () => {
  prepare()
  const input = await paired(scene)
  const decision = await adapter.evaluateCompatibility(input)
  expect(decision.verdict).toBe('reuse_latest')
  const latest = {
    ...input.pairedFacts,
    inventoryHash: input.inventoryHash,
    noPendingReplay: true,
    knownSchemaVersion: input.pairedFacts.schemaVersion
  }
  const known = { ...input, target: decision.target, snapshot: input.pairedFacts, latest }
  for (const incomplete of [
    { ...known, latest: { ...latest, knownSchemaVersion: undefined } },
    { ...known, snapshot: { ...input.pairedFacts, schemaVersion: undefined } }
  ]) {
    expect(evaluateCompatibility(incomplete)).toMatchObject({
      verdict: 'refuse',
      reason: 'unknown_compatibility'
    })
  }
})
