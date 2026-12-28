import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { AUTOMATION_RUN_CANCELLED_ERROR } from '../../../shared/automations/history/automation-run'
import { ANSWERED_TOGETHER_NOTICE } from '../../../shared/automations/history/automation-run-answered-together'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import { readAuthoritativeLayout } from './authoritative-layout'
import { pendingStarts } from './automation-start-replay'
import { createRecoveryTestScene, type RecoveryTestScene } from './data-recovery.test-fixture'
import { scanReplaySources } from './public-restore-admission'
import {
  collectOfflineReplayEvidence,
  pendingAutomationRuns,
  replayEvidencePath,
  verifyNoPendingReplay
} from './replay-evidence'

const at = 1_800_000_000_000
const wait = {
  id: 'wait',
  enabled: true,
  createdAt: at - 600_000,
  once: { by: at + 3_600_000 },
  nextRunAt: at + 3_600_000
}
const failed = {
  id: 'run',
  automationId: 'wait',
  trigger: 'event',
  status: 'dispatch_failed',
  retryableStartFailure: true,
  createdAt: at - 300_000,
  scheduledFor: at - 300_000,
  event: { key: 'private' }
}
const state = (automationRuns: unknown[]) => ({ automations: [wait], automationRuns })
let scene: RecoveryTestScene | undefined
afterEach(() => {
  vi.restoreAllMocks()
  scene?.cleanup()
  scene = undefined
})

it('keeps an unresolved start pending through backoff, using the last failure time and all attempts', () => {
  const latest = { ...failed, id: 'two', trigger: 'scheduled', launchedAt: at - 1 }
  const history = state([latest, failed])
  expect(pendingStarts(history, at + 299_998)).toEqual(['waiting'])
  expect(pendingStarts(history, at + 299_999)).toEqual(['retry'])
  expect(
    pendingStarts(state([failed, { ...latest, trigger: 'manual', status: 'completed' }]), at)
  ).toEqual(['retry'])
  expect(
    pendingStarts(
      state([failed, { ...latest, status: 'skipped_unavailable', retryableStartFailure: false }]),
      at
    )
  ).toEqual(['retry'])
})

it('leaves clean, cancelled, manual, disabled, deleted, claimed and exhausted waits alone', () => {
  const terminal = { ...failed, retryableStartFailure: false }
  for (const snapshot of [
    state([]),
    state([terminal]),
    state([{ ...terminal, error: AUTOMATION_RUN_CANCELLED_ERROR }]),
    state([{ ...failed, trigger: 'manual' }]),
    state([failed, { ...terminal, id: 'finished', status: 'completed' }]),
    state(Array.from({ length: 5 }, (_, n) => ({ ...failed, id: String(n) }))),
    { ...state([failed]), automations: [] },
    { ...state([failed]), automations: [{ ...wait, enabled: false }] },
    { ...state([failed]), automations: [{ ...wait, once: undefined }] }
  ]) {
    expect(pendingStarts(snapshot, at)).toEqual([])
  }
})

it('refuses ambiguous retry evidence instead of treating it as completed or exhausted', async () => {
  scene = createRecoveryTestScene()
  const layout = await readAuthoritativeLayout(scene)
  for (const invalid of [
    state([{ ...failed, createdAt: 'bad' }]),
    state([{ ...failed, startedAt: -1 }]),
    state([{ ...failed, automationId: undefined }]),
    state([{ ...failed, trigger: 'unexpected' }]),
    state([{ ...failed, retryableStartFailure: 'yes' }]),
    state(Array.from({ length: 5 }, () => ({ ...failed }))),
    { ...state([failed]), automations: [wait, wait] }
  ]) {
    scene.writeUserData('orca-data.json', JSON.stringify(invalid))
    expect(await pendingAutomationRuns(layout, scene.fs, at)).toMatchObject({ count: -1 })
  }
})

it('evaluates the same retained and repaired rows that the public profile loader sees', () => {
  const old = {
    ...failed,
    id: 'old',
    createdAt: at - 600_000,
    status: 'completed',
    retryableStartFailure: false
  }
  const newer = Array.from({ length: 99 }, (_, index) => ({
    ...failed,
    id: String(index),
    status: 'skipped_unavailable',
    retryableStartFailure: false
  }))
  expect(pendingStarts(state([old, ...newer, failed]), at)).toEqual(['retry'])
  expect(pendingStarts(state([{ ...failed, error: ANSWERED_TOGETHER_NOTICE }]), at)).toEqual([])
})

it('rechecks a retained evidence timestamp at the current clock and never exposes the event', async () => {
  scene = createRecoveryTestScene()
  const now = vi.spyOn(Date, 'now').mockReturnValue(at)
  const layout = await readAuthoritativeLayout(scene)
  const path = replayEvidencePath(scene.recoveryRoot)
  scene.writeUserData('orca-data.json', JSON.stringify(state([])))
  const original = await collectOfflineReplayEvidence(layout, scene.fs, at)
  expect(original.noPendingReplay).toBe(true)
  writeFileSync(path, JSON.stringify(original))
  scene.writeUserData(
    'orca-data.json',
    JSON.stringify(state([{ ...failed, createdAt: at - 60_000 }]))
  )
  for (const [delta, reason] of [
    [59_999, 'waiting'],
    [60_000, 'due']
  ] as const) {
    now.mockReturnValue(at + delta)
    const current = await verifyNoPendingReplay(scene, path)
    expect(current.ok).toBe(false)
    expect(current.evidence.createdAt).toBe(at)
    expect(current.evidence.facts[0].detail).toContain(reason)
    expect(JSON.stringify(current)).not.toContain('private')
  }
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(original)
})

it('does not let another profile claim a retry retained only in the last profile WAL', async () => {
  scene = createRecoveryTestScene()
  scene.writeUserData(
    'profiles/first/orca-data.json',
    JSON.stringify(state([{ ...failed, status: 'completed', retryableStartFailure: false }]))
  )
  const dir = join(scene.userDataPath, 'profiles', 'second')
  mkdirSync(dir, { recursive: true })
  const original = join(scene.root, 'writer.db')
  const live = join(dir, 'profile-state.db')
  const { db } = openProfileStateDatabase(original, 'second')
  try {
    importProfileStateJson(db, JSON.stringify(state([failed])))
    for (const suffix of ['', '-wal']) {
      copyFileSync(original + suffix, live + suffix)
    }
  } finally {
    db.close()
  }
  const wal = readFileSync(`${live}-wal`)
  expect(wal.length).toBeGreaterThan(32)
  const layout = await readAuthoritativeLayout(scene)
  expect(await pendingAutomationRuns(layout, scene.fs, at)).toEqual({
    count: 1,
    retryState: 'retry'
  })
  const findings = await scanReplaySources({ layout, fs: scene.fs, now: at })
  expect(findings).toMatchObject({
    pendingAutomationRuns: true,
    overdueScheduledAutomations: true,
    unreadable: []
  })
  const after = readFileSync(`${live}-wal`)
  expect(after.length).toBe(wal.length)
  expect(after.equals(wal)).toBe(true)
})

it('uses the current profile over a spent retry in its retained import source', async () => {
  scene = createRecoveryTestScene()
  scene.writeUserData('orca-data.json', JSON.stringify(state([failed])))
  scene.writeUserData(
    'profiles/local-default/orca-data.json',
    JSON.stringify(
      state([failed, { ...failed, id: 'done', status: 'completed', retryableStartFailure: false }])
    )
  )
  const layout = await readAuthoritativeLayout(scene)
  expect(await scanReplaySources({ layout, fs: scene.fs, now: at })).toMatchObject({
    pendingAutomationRuns: false,
    overdueScheduledAutomations: false,
    unreadable: []
  })
})
