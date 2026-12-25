import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readStartupSuspension, SENTINEL_PROTOCOL_V1 } from './startup-suspension'
import {
  startupSuspendsAutomationLaunches,
  installStartupControl,
  resetStartupControlForTests
} from './startup-side-effects'
import { primeStartupControl } from './startup-control-precheck'
import { writeSuspensionSentinel, suspensionEvidenceHash, SUSPENSION_SENTINEL } from './suspension'
import { createLocalRecoveryFs } from './local-recovery-fs'
import { collectInventory, inventoryHash } from './inventory'
import type { DataLayoutInput } from './types'

const directories: string[] = []

afterEach(() => {
  resetStartupControlForTests()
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
    await writeSentinel(root, SENTINEL_PROTOCOL_V1)
    const fs = createLocalRecoveryFs()
    const recoveryRoot = layout(root).recoveryRoot
    const state = await readStartupSuspension(fs, recoveryRoot)
    expect(state.active).toBe(true)
    expect(state.declaredSupport).toBe(true)
    expect(state.provesWritersStopped).toBe(false)
    expect(state.release).toBe('explicit')
    installStartupControl(await primeStartupControl(fs, recoveryRoot), recoveryRoot)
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
    const fs = createLocalRecoveryFs()
    await writeSentinel(root, SENTINEL_PROTOCOL_V1)
    const { issueVerifiedRelease } = await import('./release-issuance')
    const issued = await issueVerifiedRelease({
      userDataPath: layout(root).userDataPath,
      recoveryRoot,
      orcaHome: layout(root).orcaHome,
      businessChecksPassed: true
    })
    expect(issued.ok).toBe(true)
    installStartupControl(await primeStartupControl(fs, recoveryRoot), recoveryRoot)
    expect(startupSuspendsAutomationLaunches(recoveryRoot)).toBe(false)
  })
})
