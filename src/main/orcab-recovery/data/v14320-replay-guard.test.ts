import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRecoveryTestScene } from './data-recovery.test-fixture'
import {
  collectOfflineReplayEvidence,
  verifyNoPendingReplay,
  replayEvidencePath
} from './replay-evidence'
import { readAuthoritativeLayout } from './authoritative-layout'
import {
  startupSideEffectDecision,
  startupControlState,
  installStartupControl,
  resetStartupControlForTests,
  REPLAY_CAPABLE_SIDE_EFFECTS,
  type StartupSideEffect
} from './startup-side-effects'
import { primeStartupControl } from './startup-control-precheck'
import { suspensionEvidenceHash } from './suspension'
import { SENTINEL_PROTOCOL_V1 } from './startup-suspension'
import { createLocalRecoveryFs } from './local-recovery-fs'
import { issueVerifiedRelease, verifyIssuedRelease } from './release-issuance'

const directories: string[] = []
afterEach(() => {
  resetStartupControlForTests()
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function roots(): { root: string; userDataPath: string; recoveryRoot: string; orcaHome: string } {
  const base = mkdtempSync(join(tmpdir(), 'orcab-v14320-final-'))
  directories.push(base)
  for (const dir of ['userData', 'recovery', 'orcaHome']) {
    mkdirSync(join(base, dir), { recursive: true })
  }
  return {
    root: base,
    userDataPath: join(base, 'userData'),
    recoveryRoot: join(base, 'recovery'),
    orcaHome: join(base, 'orcaHome')
  }
}

function writeSentinel(
  recoveryRoot: string,
  buildId = 'orcab-target',
  unknownProtocol = false
): void {
  writeFileSync(
    join(recoveryRoot, 'orcab-suspension.json'),
    JSON.stringify({
      version: 1,
      token: 'token-1',
      buildId,
      protocol: unknownProtocol ? 'unknown-protocol' : SENTINEL_PROTOCOL_V1,
      createdAt: 1,
      scopes: 'declared-sentinel-v1-only',
      provesWritersStopped: false,
      release: 'explicit',
      evidenceHash: suspensionEvidenceHash({
        ownershipResolved: true,
        writersStopped: true,
        inventoryHash: 'x',
        noReplayGuarantee: false,
        buildId
      })
    })
  )
}

function layout(r: ReturnType<typeof roots>) {
  return { userDataPath: r.userDataPath, recoveryRoot: r.recoveryRoot, orcaHome: r.orcaHome }
}

async function prime(r: ReturnType<typeof roots>): Promise<void> {
  installStartupControl(
    await primeStartupControl(createLocalRecoveryFs(), r.recoveryRoot),
    r.recoveryRoot
  )
}

function scene(): { r: ReturnType<typeof roots> } & ReturnType<typeof createRecoveryTestScene> {
  const created = createRecoveryTestScene()
  directories.push(created.root)
  return Object.assign(created, {
    r: {
      root: created.root,
      userDataPath: created.userDataPath,
      recoveryRoot: created.recoveryRoot,
      orcaHome: created.orcaHome
    }
  })
}

describe('v1.4.320 unified startup control', () => {
  it('leaves normal startup unchanged for every side effect', async () => {
    const r = roots()
    await prime(r)
    const allEffects: readonly StartupSideEffect[] = [
      ...REPLAY_CAPABLE_SIDE_EFFECTS,
      'connectorConnect',
      'chatJournalServing'
    ]
    for (const effect of allEffects) {
      expect(startupSideEffectDecision(effect, r.recoveryRoot)).toMatchObject({
        admitted: true,
        reason: 'no-suspension'
      })
    }
    expect(startupControlState(r.recoveryRoot).active).toBe(false)
  })

  it('blocks replay-capable work while suspended but not unrelated startup', async () => {
    const r = roots()
    writeSentinel(r.recoveryRoot)
    await prime(r)
    for (const effect of REPLAY_CAPABLE_SIDE_EFFECTS) {
      expect(startupSideEffectDecision(effect, r.recoveryRoot)).toMatchObject({
        admitted: false,
        reason: 'suspended'
      })
    }
    expect(startupSideEffectDecision('connectorConnect', r.recoveryRoot).admitted).toBe(true)
    expect(startupSideEffectDecision('chatJournalServing', r.recoveryRoot).admitted).toBe(true)
  })

  it('fails closed on an unsupported sentinel and never auto-releases', async () => {
    const r = roots()
    writeSentinel(r.recoveryRoot, 'old-public-build', true)
    await prime(r)
    expect(startupSideEffectDecision('scheduleRebootRecovery', r.recoveryRoot)).toMatchObject({
      admitted: false,
      reason: 'unsupported-sentinel'
    })
    expect(startupControlState(r.recoveryRoot).explicitRelease).toBe(false)
  })

  it('does not release on an external boolean: evidence must be formally issued', async () => {
    const r = roots()
    writeSentinel(r.recoveryRoot)
    writeFileSync(
      join(r.recoveryRoot, 'orcab-suspension-release.json'),
      JSON.stringify({ token: 'token-1', explicit: true })
    )
    writeFileSync(
      join(r.recoveryRoot, 'orcab-no-pending-replay.json'),
      JSON.stringify({ noPendingReplay: true })
    )
    await prime(r)
    expect(startupSideEffectDecision('scheduleRebootRecovery', r.recoveryRoot).reason).toBe(
      'suspended'
    )
    expect(startupControlState(r.recoveryRoot).evidenceVerified).toBe(false)
  })

  it('admits replay-capable work only after the formal release API succeeds', async () => {
    const created = scene()
    const r = created.r
    writeSentinel(r.recoveryRoot)
    const refused = await issueVerifiedRelease({ ...layout(r), businessChecksPassed: false })
    expect(refused).toMatchObject({ ok: false })
    const issued = await issueVerifiedRelease({ ...layout(r), businessChecksPassed: true })
    expect(issued.ok).toBe(true)
    if (!issued.ok) {
      throw new Error(issued.detail)
    }
    await prime(r)
    expect(startupSideEffectDecision('scheduleRebootRecovery', r.recoveryRoot)).toMatchObject({
      admitted: true,
      reason: 'explicit-release'
    })
    expect(startupControlState(r.recoveryRoot).evidenceVerified).toBe(true)
    expect((await verifyIssuedRelease(layout(r))).ok).toBe(true)
  })

  it('computes noPendingReplay offline from authoritative profiles and durable queues', async () => {
    const created = scene()
    const r = created.r
    const l = await readAuthoritativeLayout({ ...layout(r), fs: created.fs })
    const evidence = await collectOfflineReplayEvidence(l, created.fs)
    expect(evidence.noPendingReplay).toBe(true)
    expect(evidence.facts.map((fact) => fact.name)).toEqual(['automation-runs', 'bot-queues'])
    const path = replayEvidencePath(r.recoveryRoot)
    writeFileSync(path, JSON.stringify(evidence))
    expect(await verifyNoPendingReplay({ ...layout(r), fs: created.fs }, path)).toMatchObject({
      ok: true,
      noPendingReplay: true
    })
  })

  it('refuses evidence when the authoritative layout is unreadable', async () => {
    const created = scene()
    const r = created.r
    writeFileSync(join(r.userDataPath, 'orca-profile-index.json'), '{"profiles":"broken"}')
    const l = await readAuthoritativeLayout({ ...layout(r), fs: created.fs })
    const evidence = await collectOfflineReplayEvidence(l, created.fs)
    expect(evidence.noPendingReplay).toBe(false)
    expect(evidence.facts.some((fact) => fact.name === 'authoritative-layout')).toBe(true)
  })

  it('keeps userDataPath and recoveryRoot distinct', async () => {
    const created = scene()
    const r = created.r
    expect(r.userDataPath).not.toBe(r.recoveryRoot)
    writeSentinel(r.recoveryRoot)
    const issued = await issueVerifiedRelease({ ...layout(r), businessChecksPassed: true })
    expect(issued.ok).toBe(true)
    expect(await created.fs.lstat(join(r.userDataPath, 'orcab-suspension.json'))).toBeNull()
    expect(
      await created.fs.lstat(join(r.recoveryRoot, 'orcab-no-pending-replay.json'))
    ).not.toBeNull()
  })
})
