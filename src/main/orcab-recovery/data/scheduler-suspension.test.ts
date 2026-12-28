import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AutomationService } from '../../automations/automation-service'
import { closeTestStores, testState } from '../../persistence/persistence-test-harness'
import { storeWith } from '../../automations/automation-launch.test-fixture'
import { createRecoveryTestScene } from './data-recovery.test-fixture'
import { cancelVerifiedSuspension } from './release-issuance'
import {
  primeScene,
  suspendScene,
  installStartupWorkerFixture
} from './startup-control.test-fixture'
import { startupSuspendsAutomationLaunches } from './startup-side-effects'

installStartupWorkerFixture()
let scene: ReturnType<typeof createRecoveryTestScene>
beforeEach(() => {
  scene = createRecoveryTestScene()
  testState.dir = join(scene.root, 'scheduler-store')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-30T09:31:00Z'))
})

afterEach(async () => {
  await closeTestStores()
  vi.useRealTimers()
  scene.cleanup()
})

it('leaves restart catch-up untouched while suspended and dispatches exactly once after cancellation', async () => {
  const binding = await suspendScene(scene)
  await primeScene(scene)
  const { store, automation } = await storeWith({ agentId: 'codex' })
  const run = store.parts.automations.createAutomationRun(
    automation,
    Date.parse('2026-11-30T09:30:00Z'),
    'scheduled'
  )
  await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
  const status = () =>
    store.listAutomationRuns(automation.id).find((row) => row.id === run.id)?.status
  let launches = 0
  const service = new AutomationService(store, {
    shouldSuspendAutomationLaunches: startupSuspendsAutomationLaunches,
    terminalLauncher: {
      available: () => true,
      launch: async () => {
        launches++
        return { workspaceId: 'r1::wt1', terminalSessionId: 'tab-1' }
      }
    },
    terminalObserver: {
      resolveRunTerminal: () => null,
      observeCompletion: () => new Promise(() => {})
    }
  })
  try {
    service.start()
    expect((await cancelVerifiedSuspension(binding)).ok).toBe(true)
    expect(status()).toBe('pending')
    expect(launches).toBe(0)
    await primeScene(scene)
    service.start()
    await vi.waitFor(() => expect(status()).toBe('dispatched'))
    expect(launches).toBe(1)
  } finally {
    service.stop()
  }
})
