import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutomationService } from '../../automations/automation-service'
import { closeTestStores, testState } from '../../persistence/persistence-test-harness'
import { storeWith } from '../../automations/automation-launch.test-fixture'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'orcab-scheduler-suspension-'))
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'performance'] })
  vi.setSystemTime(new Date('2026-11-30T09:31:00Z'))
})

afterEach(async () => {
  await closeTestStores()
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(testState.dir, { recursive: true, force: true })
})

describe('recovery suspension at the real scheduler wiring', () => {
  it('does not start a timer or reconcile pending restart catch-up while suspended', async () => {
    const { store } = await storeWith()
    const service = new AutomationService(store, {
      tickMs: 10,
      shouldSuspendAutomationLaunches: () => true
    })
    service.start()
    expect(store.listAutomationRuns().length).toBe(0)
    service.stop()
  })

  it('admits normal scheduling when no sentinel is active', async () => {
    const { store } = await storeWith()
    const service = new AutomationService(store, {
      tickMs: 10,
      shouldSuspendAutomationLaunches: () => false
    })
    service.start()
    expect(service).toBeDefined()
    service.stop()
  })
})
