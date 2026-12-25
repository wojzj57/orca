import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRecoveryTestScene, seedProfileDatabase } from './data-recovery.test-fixture'
import {
  createAndVerifyRecoveryPoint,
  evaluateCompatibility,
  precheckAndSuspend,
  restoreWithConfirmation,
  sealLatestData,
  verifyAfterRestart,
  verifySeal,
  differencesHash,
  collectInventory,
  createRecoveryAdapter
} from './index'
import { readTransaction, restoreTransactionPath } from './restore-transaction'
import { readManifest } from './recovery-manifest'
import {
  evaluatePublicRestore,
  PUBLIC_BUILD_VERSION,
  UNMODIFIED_PUBLIC_BUILD_ID
} from './public-restore-admission'
import { classify } from './inventory-classification'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { profileStateDatabaseFile } from '../../../shared/orca-profiles/profile-state-storage-paths'
import type { InstallerQuiescence } from './public-restore-admission'
import type { TargetBuild } from './types'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function roots() {
  const base = mkdtempSync(join(tmpdir(), 'orcab-v14320-scenarios-'))
  directories.push(base)
  const userDataPath = join(base, 'userData')
  const recoveryRoot = join(base, 'recovery')
  const orcaHome = join(base, 'orcaHome')
  const installRoot = join(base, 'public-install')
  for (const dir of [userDataPath, recoveryRoot, orcaHome, installRoot]) {
    mkdirSync(dir, { recursive: true })
  }
  return { base, userDataPath, recoveryRoot, orcaHome, installRoot }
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

function quiescence(): InstallerQuiescence {
  return {
    ownershipResolved: true,
    uninstallerResolved: true,
    pathsOwned: true,
    writersStopped: true,
    earlyLaunchBlocked: true
  }
}

function publicInstall(installRoot: string): void {
  writeFileSync(
    join(installRoot, 'package.json'),
    JSON.stringify({ version: PUBLIC_BUILD_VERSION })
  )
  writeFileSync(join(installRoot, '.build-hash'), '0123456789abcdef')
}

function legacySnapshot(userDataPath: string): void {
  writeFileSync(
    join(userDataPath, 'orca-data.json'),
    JSON.stringify({
      automations: [{ id: 'future', enabled: true, nextRunAt: 9999999999999 }],
      automationRuns: [{ id: 'done', status: 'completed' }]
    })
  )
}

describe('audit-required positive and negative scenarios', () => {
  it('admits an unmodified public build only with supported offline state, clear replay sources and quiescence', async () => {
    const r = roots()
    publicInstall(r.installRoot)
    legacySnapshot(r.userDataPath)
    const result = await evaluatePublicRestore({
      installRoot: r.installRoot,
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      fs: createRecoveryAdapter().fs,
      installer: quiescence(),
      verifiedCopy: true,
      snapshotCompatible: true,
      now: 1000
    })
    expect(result.verdict).toBe('admit')
    expect(result.facts.unmodifiedPublicBuild).toBe(true)
    expect(result.facts.offlineStateSupported).toBe(true)
    expect(result.facts.replaySourcesClear).toBe(true)
    expect(result.facts.installerQuiescence).toBe(true)
    void UNMODIFIED_PUBLIC_BUILD_ID
  })

  it('refuses when the target is modified, offline state unsupported, replay sources or quiescence missing', async () => {
    const r = roots()
    publicInstall(r.installRoot)
    legacySnapshot(r.userDataPath)
    const base = {
      installRoot: r.installRoot,
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      fs: createRecoveryAdapter().fs,
      verifiedCopy: true,
      snapshotCompatible: true,
      now: 1000
    }
    expect(
      (
        await evaluatePublicRestore({
          ...base,
          installer: { ...quiescence(), writersStopped: false }
        })
      ).verdict
    ).toBe('refuse')
    expect(
      (await evaluatePublicRestore({ ...base, installer: quiescence(), snapshotCompatible: false }))
        .verdict
    ).toBe('refuse')
    writeFileSync(
      join(r.installRoot, 'package.json'),
      JSON.stringify({ version: '1.4.319-custom' })
    )
    expect((await evaluatePublicRestore({ ...base, installer: quiescence() })).verdict).toBe(
      'refuse'
    )
    writeFileSync(
      join(r.installRoot, 'package.json'),
      JSON.stringify({ version: PUBLIC_BUILD_VERSION })
    )
    mkdirSync(join(r.userDataPath, 'profiles', 'profile-a'), { recursive: true })
    writeFileSync(profileStateDatabaseFile(join(r.userDataPath, 'profiles', 'profile-a')), 'x')
    expect((await evaluatePublicRestore({ ...base, installer: quiescence() })).verdict).toBe(
      'refuse'
    )
    writeFileSync(
      join(r.userDataPath, 'connector-turn-outbox.json'),
      JSON.stringify({ pending: [1] })
    )
    expect((await evaluatePublicRestore({ ...base, installer: quiescence() })).verdict).toBe(
      'refuse'
    )
    const rejected = await evaluatePublicRestore({ ...base, installer: quiescence() })
    expect(rejected.recovery.length).toBeGreaterThan(0)
    expect(rejected.reason.length).toBeGreaterThan(0)
  })

  it('refuses an overdue scheduled automation even with no pending run or owed mail', async () => {
    const r = roots()
    publicInstall(r.installRoot)
    legacySnapshot(r.userDataPath)
    writeFileSync(
      join(r.userDataPath, 'orca-data.json'),
      JSON.stringify({
        automations: [{ id: 'overdue', enabled: true, nextRunAt: 500 }],
        automationRuns: []
      })
    )
    const result = await evaluatePublicRestore({
      installRoot: r.installRoot,
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      fs: createRecoveryAdapter().fs,
      installer: quiescence(),
      verifiedCopy: true,
      snapshotCompatible: true,
      now: 1000
    })
    expect(result.verdict).toBe('refuse')
    expect(result.facts.findings.overdueScheduledAutomations).toBe(true)
    expect(result.reason).toContain('overdue scheduled automations')
  })

  it('scans multiple authoritative profiles and finds a pending run only in the last one', () => {
    const created = createRecoveryTestScene()
    directories.push(created.root)
    const index = join(created.userDataPath, 'orca-profile-index.json')
    const ids = ['alpha-profile', 'beta-profile', 'omega-profile']
    writeFileSync(
      index,
      JSON.stringify({
        schemaVersion: 1,
        activeProfileId: ids[0],
        profiles: ids.map((id) => ({
          id,
          name: id,
          avatar: { kind: 'initials', initials: 'T', color: 'neutral' },
          kind: 'local',
          createdAt: 1,
          updatedAt: 1,
          lastOpenedAt: 1
        }))
      })
    )
    for (const id of ids) {
      const dir = join(created.userDataPath, 'profiles', id)
      mkdirSync(dir, { recursive: true })
      const db = openProfileStateDatabase(profileStateDatabaseFile(dir), id).db
      try {
        if (id === ids[2]) {
          db.prepare(
            'INSERT INTO profile_state_automation_runs (run_id, ordinal, payload, content_hash, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).run('p1', 1, JSON.stringify({ id: 'p1', status: 'pending' }), 'h', 1, 1)
        }
      } finally {
        db.close()
      }
    }
    const layout = {
      userDataPath: created.userDataPath,
      recoveryRoot: created.recoveryRoot,
      orcaHome: created.orcaHome,
      fs: created.fs
    }
    return import('./replay-evidence').then(async ({ collectOfflineReplayEvidence }) => {
      const evidence = await collectOfflineReplayEvidence(
        await import('./authoritative-layout').then(({ readAuthoritativeLayout }) =>
          readAuthoritativeLayout(layout)
        ),
        created.fs
      )
      expect(evidence.noPendingReplay).toBe(false)
      expect(evidence.facts[0]).toMatchObject({ name: 'automation-runs', pending: true })
    })
  })

  it('does not misclassify business files that merely contain excluded substrings', () => {
    expect(classify('chat/token-usage-ledger.json')).toEqual({ kind: 'business' })
    expect(classify('bots/session-store-notes.json')).toEqual({ kind: 'bot-state' })
    expect(classify('exports/chat.pending.json')).toEqual({ kind: 'business' })
    expect(classify('Cache/state.json').exclude).toBe('runtime-or-cache')
    expect(classify('session.lock').exclude).toBe('credential-or-lock')
    expect(classify('orca-data.json.bak.2').exclude).toBe('rotating-backup-or-export')
  })

  it('resumes a restore interrupted mid-write without a second destructive pass', async () => {
    const created = createRecoveryTestScene()
    directories.push(created.root)
    const opened = seedProfileDatabase(created)
    created.writeUserData('orca-data.json', '{"legacy":true}')
    created.writeOrcaHome('bots/bot-a/SOUL.md', 'soul')
    opened.close()
    const layout = {
      userDataPath: created.userDataPath,
      orcaHome: created.orcaHome,
      recoveryRoot: created.recoveryRoot,
      extraRoots: [created.attachmentRoot]
    }
    const pre = await precheckAndSuspend({
      ...layout,
      fs: created.fs,
      ownershipResolved: true,
      writersStopped: true,
      suspensionSemantics: target().suspensionSemantics
    })
    expect(pre.ok).toBe(true)
    const point = await createAndVerifyRecoveryPoint({
      ...layout,
      fs: created.fs,
      freeSpace: created.freeSpace
    })
    if (!point.ok) {
      throw new Error(point.detail)
    }
    const latest = await collectInventory(layout, created.fs)
    if (!latest.ok) {
      throw new Error(latest.detail)
    }
    const compat = evaluateCompatibility({
      recoveryPoint: point.recoveryPoint,
      verifiedCopy: true,
      target: target(),
      latest: {
        inventoryHash: latest.preflight.inventoryHash,
        newestRecordAt: 200,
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
    const sealed = await sealLatestData({
      ...layout,
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPoint: point.recoveryPoint,
      inventoryHash: latest.preflight.inventoryHash,
      differenceHash: differencesHash(compat.differences)
    })
    if (!sealed.ok) {
      throw new Error(sealed.detail)
    }
    expect(await verifySeal(created.fs, created.recoveryRoot, sealed.seal)).toBeNull()
    const current = await collectInventory(layout, created.fs)
    if (!current.ok) {
      throw new Error(current.detail)
    }
    const base = {
      ...layout,
      fs: created.fs,
      freeSpace: created.freeSpace,
      recoveryPoint: point.recoveryPoint,
      target: target(),
      verdict: compat.verdict,
      restartPermission: 'declared' as const,
      differences: compat.differences,
      newestRecordAt: 200,
      snapshotIdentityDomains: ['local-default'],
      noPendingReplay: true,
      verifiedCopy: true,
      writersStopped: true,
      inventoryHash: current.preflight.inventoryHash,
      sealInventoryHash: sealed.seal.inventoryHash,
      seal: sealed.seal,
      confirmation: {
        explicit: true as const,
        targetBuildId: 'orcab-target',
        recoveryPointId: point.recoveryPoint.id,
        differencesHash: differencesHash(compat.differences),
        sealId: sealed.seal.id,
        acknowledgedAt: 1
      }
    }
    const interrupted = await restoreWithConfirmation({ ...base, failAfterEntries: 1 })
    expect(interrupted).toMatchObject({ ok: false, reason: 'io_error' })
    const progress = await readTransaction(
      created.fs,
      restoreTransactionPath(created.recoveryRoot, point.recoveryPoint.id)
    )
    expect(progress?.phase).toBe('writing')
    expect(progress?.completed.length).toBe(1)
    const manifest = await readManifest(created.fs, point.recoveryPoint.manifestPath)
    expect(manifest).not.toBeNull()
    const resumed = await restoreWithConfirmation(base)
    expect(resumed.ok).toBe(true)
    if (!resumed.ok) {
      throw new Error(resumed.detail)
    }
    const final = await readTransaction(
      created.fs,
      restoreTransactionPath(created.recoveryRoot, point.recoveryPoint.id)
    )
    expect(final?.phase).toBe('committed')
    const replay = await restoreWithConfirmation(base)
    expect(replay.ok).toBe(false)
    expect(['already_consumed', 'state_changed']).toContain(
      replay.ok === false ? replay.reason : ''
    )
    const post = await verifyAfterRestart({
      ...layout,
      fs: created.fs,
      recoveryPoint: point.recoveryPoint,
      suspension: resumed.suspension,
      businessChecks: [{ name: 'chat', passed: true }],
      writableDatabaseChanged: true
    })
    expect(post.verdict).toBe('consistent')
  })
})
