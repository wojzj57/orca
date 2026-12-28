import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, onTestFinished, vi } from 'vitest'
import * as workerPaths from '../../worker-threads/worker-thread-entry-path'
import { createLocalRecoveryFs } from './local-recovery-fs'
import { precheckAndSuspend } from './recovery-operations'
import { primeStartupControl } from './startup-control-precheck'
import {
  installStartupControl,
  resetStartupControlForTests,
  startupSideEffectDecision
} from './startup-side-effects'
import type { DataLayoutInput } from './types'

export const expectedBuildId = '1.4.322-b1'

const filename = 'profile-state-backup-worker-entry.js'

async function buildWorker(root: string) {
  await build({
    entryPoints: [
      resolve('src/main/persistence/profile-state/backup/profile-state-backup-worker-entry.ts')
    ],
    outfile: join(root, filename),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent'
  })
}

function redirectWorkerEntry(root: string) {
  const resolveEntry = workerPaths.resolveWorkerThreadEntryPath
  const entry = vi
    .spyOn(workerPaths, 'resolveWorkerThreadEntryPath')
    .mockImplementation((layout, name) =>
      name === filename ? join(root, filename) : resolveEntry(layout, name)
    )
  return () => entry.mockRestore()
}

export function installStartupWorkerFixture() {
  let root: string
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'orcab-startup-worker-'))
    await buildWorker(root)
  })
  beforeEach(() => redirectWorkerEntry(root))
  afterEach(resetStartupControlForTests)
  afterAll(() => rmSync(root, { recursive: true, force: true }))
}

export async function primeTestHost(root: string) {
  if (startupSideEffectDecision('usageLimitContinueStart').reason !== 'unprimed') {
    return
  }
  await buildWorker(root)
  const restore = redirectWorkerEntry(root)
  try {
    onTestFinished(resetStartupControlForTests)
    await primeScene({
      userDataPath: join(root, 'userData'),
      orcaHome: join(root, 'home'),
      recoveryRoot: join(root, 'recovery')
    })
  } finally {
    restore()
  }
}

export async function suspendScene({ userDataPath, orcaHome, recoveryRoot }: DataLayoutInput) {
  const paths = { userDataPath, orcaHome, recoveryRoot, operationId: 'operation-1' }
  const prep = await precheckAndSuspend({
    ...paths,
    fs: createLocalRecoveryFs(),
    ownershipResolved: true,
    writersStopped: true,
    suspensionSemantics: { kind: 'sentinel-v1', buildId: expectedBuildId }
  })
  if (!prep.ok) {
    throw new Error(prep.detail)
  }
  return { ...paths, expectedBuildId, token: prep.suspension.token }
}

export async function primeScene(
  { userDataPath, orcaHome, recoveryRoot }: DataLayoutInput,
  buildId = expectedBuildId
) {
  const reader = await primeStartupControl(createLocalRecoveryFs(), recoveryRoot, {
    userDataPath,
    orcaHome,
    expectedBuildId: buildId
  })
  installStartupControl(reader, recoveryRoot)
  return reader
}
