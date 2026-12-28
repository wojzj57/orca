import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readStartupSuspension } from './startup-suspension'
import { startupSuspendsAutomationLaunches } from './startup-side-effects'
import {
  primeScene,
  suspendScene,
  installStartupWorkerFixture,
  expectedBuildId
} from './startup-control.test-fixture'
import { writeSuspensionSentinel, suspensionEvidenceHash, SUSPENSION_SENTINEL } from './suspension'
import { createLocalRecoveryFs } from './local-recovery-fs'
import { collectInventory, inventoryHash } from './inventory'
import type { DataLayoutInput } from './types'

installStartupWorkerFixture()
const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function temporaryRoot(): string {
  const directory = mkdtempSync(join(tmpdir(), 'orcab-startup-suspension-'))
  directories.push(directory)
  return directory
}

function layout(root: string): DataLayoutInput {
  return {
    userDataPath: join(root, 'userData'),
    orcaHome: join(root, 'orcaHome'),
    recoveryRoot: join(root, 'recovery')
  }
}

async function writeSentinel(root: string, buildId: string): Promise<void> {
  const input = layout(root)
  const fs = createLocalRecoveryFs()
  const inventory = await collectInventory(input, fs)
  if (!inventory.ok) {
    throw new Error(inventory.detail)
  }
  await writeSuspensionSentinel(fs, input.recoveryRoot, {
    buildId,
    token: 'token-1',
    createdAt: 1,
    evidenceHash: suspensionEvidenceHash({
      ownershipResolved: true,
      writersStopped: true,
      inventoryHash: inventoryHash(inventory.preflight.inventory),
      noReplayGuarantee: false,
      buildId
    })
  })
}

describe('startup suspension guard', () => {
  it('keeps a declared-support sentinel active and never claims writers stopped', async () => {
    const root = temporaryRoot()
    await writeSentinel(root, expectedBuildId)
    const fs = createLocalRecoveryFs()
    const recoveryRoot = layout(root).recoveryRoot
    const state = await readStartupSuspension(fs, recoveryRoot)
    expect(state.active).toBe(true)
    expect(state.declaredSupport).toBe(true)
    expect(state.provesWritersStopped).toBe(false)
    expect(state.release).toBe('explicit')
    await primeScene(layout(root))
    expect(startupSuspendsAutomationLaunches(recoveryRoot)).toBe(true)
  })

  it('fails closed on a malformed or unknown sentinel', async () => {
    const root = temporaryRoot()
    const input = layout(root)
    const fs = createLocalRecoveryFs()
    await writeSentinel(root, 'unsupported-build')
    writeFileSync(
      join(input.recoveryRoot, SUSPENSION_SENTINEL),
      JSON.stringify({
        ...JSON.parse(
          require('node:fs').readFileSync(join(input.recoveryRoot, SUSPENSION_SENTINEL), 'utf8')
        ),
        protocol: 'unknown'
      })
    )
    expect((await readStartupSuspension(fs, input.recoveryRoot)).declaredSupport).toBe(false)
    expect((await readStartupSuspension(fs, input.recoveryRoot)).active).toBe(true)
    writeFileSync(join(input.recoveryRoot, SUSPENSION_SENTINEL), '{"broken":true}')
    expect((await readStartupSuspension(fs, input.recoveryRoot)).active).toBe(true)
    expect((await readStartupSuspension(fs, input.recoveryRoot)).token).toBeNull()
    rmSync(join(input.recoveryRoot, SUSPENSION_SENTINEL))
    expect((await readStartupSuspension(fs, input.recoveryRoot)).active).toBe(false)
  })

  it('does not permanently suspend after a formally issued release', async () => {
    const root = temporaryRoot()
    const recoveryRoot = layout(root).recoveryRoot
    const binding = await suspendScene(layout(root))
    const { issueVerifiedRelease } = await import('./release-issuance')
    const issued = await issueVerifiedRelease({
      ...binding,
      businessChecksPassed: true
    })
    expect(issued.ok).toBe(true)
    await primeScene(layout(root))
    expect(startupSuspendsAutomationLaunches(recoveryRoot)).toBe(false)
  })
})
