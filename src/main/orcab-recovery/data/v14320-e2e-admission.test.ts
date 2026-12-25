import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRecoveryAdapter } from './index'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { profileStateDatabaseFile } from '../../../shared/orca-profiles/profile-state-storage-paths'
import { hashProfileStatePayload } from '../../persistence/profile-state/documents/profile-state-document-validation'
import { evaluatePublicRestore } from './public-restore-admission'
import { issueVerifiedRelease, verifyIssuedRelease } from './release-issuance'
import { collectOfflineReplayEvidence } from './replay-evidence'
import { readAuthoritativeLayout } from './authoritative-layout'
import {
  installStartupControl,
  resetStartupControlForTests,
  startupSuspendsAutomationLaunches,
  startupSideEffectDecision,
  REPLAY_CAPABLE_SIDE_EFFECTS
} from './startup-side-effects'
import { primeStartupControl } from './startup-control-precheck'
import { writeSuspensionSentinel, suspensionEvidenceHash } from './suspension'
import type { InstallerQuiescence } from './public-restore-admission'

const directories: string[] = []
afterEach(() => {
  resetStartupControlForTests()
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function roots() {
  const base = mkdtempSync(join(tmpdir(), 'orcab-e2e-admission-'))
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

function quiescence(): InstallerQuiescence {
  return {
    ownershipResolved: true,
    uninstallerResolved: true,
    pathsOwned: true,
    writersStopped: true,
    earlyLaunchBlocked: true
  }
}

/** Non-example authoritative multi-profile SQLite layout with completed history, no pending work. */
function seedCompletedHistory(r: ReturnType<typeof roots>, pending = false): void {
  const ids = ['alpha-host', 'beta-team', 'omega-cloud']
  writeFileSync(
    join(r.userDataPath, 'orca-profile-index.json'),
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
  for (const [index, id] of ids.entries()) {
    const dir = join(r.userDataPath, 'profiles', id)
    mkdirSync(dir, { recursive: true })
    const db = openProfileStateDatabase(profileStateDatabaseFile(dir), id).db
    try {
      db.prepare(
        "INSERT INTO profile_state_meta (key, value) VALUES ('revision', '1') ON CONFLICT(key) DO UPDATE SET value='1'"
      ).run()
      const payload = JSON.stringify({
        id: `run-${index}`,
        status: pending && index === ids.length - 1 ? 'pending' : 'completed',
        automationId: `auto-${index}`
      })
      db.prepare(
        `INSERT INTO profile_state_automation_runs (run_id, ordinal, payload, content_hash, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(`run-${index}`, 0, payload, hashProfileStatePayload(payload), 1, 1)
      db.prepare(
        `INSERT INTO profile_state_automation_runs_meta (domain, presence, domain_version, revision, updated_at, content_hash) VALUES (?, 'array', 1, 1, 1, ?) ON CONFLICT(domain) DO UPDATE SET presence = excluded.presence, domain_version = excluded.domain_version, revision = excluded.revision, updated_at = excluded.updated_at, content_hash = excluded.content_hash`
      ).run('automationRuns', hashProfileStatePayload(`[${payload}]`))
    } finally {
      db.close()
    }
  }
  writeFileSync(
    join(r.userDataPath, 'orca-data.json'),
    JSON.stringify({
      automations: [{ id: 'future', enabled: true, nextRunAt: 9999999999999 }],
      automationRuns: []
    })
  )
}

function publicInstall(r: ReturnType<typeof roots>): void {
  writeFileSync(join(r.installRoot, 'package.json'), JSON.stringify({ version: '1.4.319' }))
  writeFileSync(join(r.installRoot, '.build-hash'), '0123456789abcdef')
}

function publicInput(
  r: ReturnType<typeof roots>,
  fs: ReturnType<typeof createRecoveryAdapter>['fs']
) {
  return {
    installRoot: r.installRoot,
    userDataPath: r.userDataPath,
    recoveryRoot: r.recoveryRoot,
    orcaHome: r.orcaHome,
    fs,
    installer: quiescence(),
    verifiedCopy: true,
    snapshotCompatible: true,
    now: 1000
  }
}

async function sentinel(
  r: ReturnType<typeof roots>,
  fs: ReturnType<typeof createRecoveryAdapter>['fs']
): Promise<void> {
  await writeSuspensionSentinel(fs, r.recoveryRoot, {
    buildId: 'orcab-target',
    token: 'token-1',
    createdAt: 1,
    evidenceHash: suspensionEvidenceHash({
      ownershipResolved: true,
      writersStopped: true,
      inventoryHash: 'x',
      noReplayGuarantee: false,
      buildId: 'orcab-target'
    })
  })
}

async function prime(
  r: ReturnType<typeof roots>,
  fs: ReturnType<typeof createRecoveryAdapter>['fs']
): Promise<void> {
  installStartupControl(await primeStartupControl(fs, r.recoveryRoot), r.recoveryRoot)
}

describe('formal end-to-end admission with real multi-profile SQLite', () => {
  it('admits a legacy offline public restore and explicitly releases a primed switch', async () => {
    const r = roots()
    const adapter = createRecoveryAdapter()
    publicInstall(r)
    // Legacy offline state is what the unmodified public build can read.
    writeFileSync(
      join(r.userDataPath, 'orca-data.json'),
      JSON.stringify({
        automations: [{ enabled: true, nextRunAt: 9999999999999 }],
        automationRuns: []
      })
    )
    const decision = await evaluatePublicRestore(publicInput(r, adapter.fs))
    expect(decision.verdict).toBe('admit')
    expect(decision.facts.replaySourcesClear).toBe(true)
    await sentinel(r, adapter.fs)
    await prime(r, adapter.fs)
    expect(startupSuspendsAutomationLaunches(r.recoveryRoot)).toBe(true)
    for (const effect of REPLAY_CAPABLE_SIDE_EFFECTS) {
      expect(startupSideEffectDecision(effect, r.recoveryRoot).admitted).toBe(false)
    }
    const issued = await issueVerifiedRelease({
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      businessChecksPassed: true
    })
    expect(issued.ok).toBe(true)
    expect(
      (
        await verifyIssuedRelease({
          userDataPath: r.userDataPath,
          recoveryRoot: r.recoveryRoot,
          orcaHome: r.orcaHome
        })
      ).ok
    ).toBe(true)
    await prime(r, adapter.fs)
    expect(startupSuspendsAutomationLaunches(r.recoveryRoot)).toBe(false)
    for (const effect of REPLAY_CAPABLE_SIDE_EFFECTS) {
      expect(startupSideEffectDecision(effect, r.recoveryRoot).admitted).toBe(true)
    }
  })

  it('accepts a completed-history multi-profile SQLite evidence scan as no pending replay', async () => {
    const r = roots()
    const adapter = createRecoveryAdapter()
    seedCompletedHistory(r)
    const layout = await readAuthoritativeLayout({
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      fs: adapter.fs
    })
    expect(layout.profileIds.length).toBe(3)
    const evidence = await collectOfflineReplayEvidence(layout, adapter.fs)
    expect(evidence.noPendingReplay).toBe(true)
    expect(evidence.facts[0]).toMatchObject({ name: 'automation-runs', pending: false })
  })

  it('refuses evidence and release when a pending run exists in the last profile', async () => {
    const r = roots()
    const adapter = createRecoveryAdapter()
    seedCompletedHistory(r, true)
    await sentinel(r, adapter.fs)
    const layout = await readAuthoritativeLayout({
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      fs: adapter.fs
    })
    const evidence = await collectOfflineReplayEvidence(layout, adapter.fs)
    expect(evidence.noPendingReplay).toBe(false)
    const issued = await issueVerifiedRelease({
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      businessChecksPassed: true
    })
    expect(issued.ok).toBe(false)
    await prime(r, adapter.fs)
    expect(startupSuspendsAutomationLaunches(r.recoveryRoot)).toBe(true)
  })

  it('refuses an overdue schedule even with completed history and no pending runs', async () => {
    const r = roots()
    const adapter = createRecoveryAdapter()
    publicInstall(r)
    writeFileSync(
      join(r.userDataPath, 'orca-data.json'),
      JSON.stringify({ automations: [{ enabled: true, nextRunAt: 500 }], automationRuns: [] })
    )
    const decision = await evaluatePublicRestore(publicInput(r, adapter.fs))
    expect(decision.verdict).toBe('refuse')
    expect(decision.facts.findings.overdueScheduledAutomations).toBe(true)
    expect(decision.reason).toContain('overdue scheduled automations')
    expect(decision.recovery.length).toBeGreaterThan(0)
  })

  it('refuses unverifiable or damaged SQLite state without issuing a release', async () => {
    const r = roots()
    const adapter = createRecoveryAdapter()
    seedCompletedHistory(r)
    const damaged = profileStateDatabaseFile(join(r.userDataPath, 'profiles', 'alpha-host'))
    writeFileSync(damaged, 'not-a-database')
    await sentinel(r, adapter.fs)
    const layout = await readAuthoritativeLayout({
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      fs: adapter.fs
    })
    const evidence = await collectOfflineReplayEvidence(layout, adapter.fs)
    expect(evidence.noPendingReplay).toBe(false)
    const issued = await issueVerifiedRelease({
      userDataPath: r.userDataPath,
      recoveryRoot: r.recoveryRoot,
      orcaHome: r.orcaHome,
      businessChecksPassed: true
    })
    expect(issued.ok).toBe(false)
  })

  it('keeps the public-build refusal distinct from a successful rollback', async () => {
    const r = roots()
    const adapter = createRecoveryAdapter()
    publicInstall(r)
    seedCompletedHistory(r)
    const decision = await evaluatePublicRestore(publicInput(r, adapter.fs))
    expect(decision.verdict).toBe('refuse')
    expect(decision.reason).not.toContain('rollback')
    expect(decision.recovery.length).toBeGreaterThan(0)
    expect(decision.facts.unmodifiedPublicBuild).toBe(true)
    expect(decision.facts.offlineStateSupported).toBe(false)
  })
})
