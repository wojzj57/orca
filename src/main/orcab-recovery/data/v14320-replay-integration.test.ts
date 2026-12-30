import { mkdirSync, statSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentHookServer } from '../../agent-hooks/server/agent-hook-server'
import { scheduleRebootRecovery } from '../../startup/pty-startup/reboot-recovery'
import { recoverRebootedTerminalTurns } from '../../runtime/terminal/recovery/rebooted-terminal-turns'
import { BotItemsHost, type BotItemsHostDeps } from '../../bots/items/bot-items-runtime'
import { BotItemsStore } from '../../bots/items/bot-items-store'
import { botItemsStoreFile } from '../../bots/items/bot-items-input'
import * as profilePaths from '../../orca-profiles/profile-storage-paths'
import { memoryBotItemsRemote } from '../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'
import { setupLayoutOwnerRuntime } from '../../runtime/terminal/layout/orca-runtime-layout-owner-start-fixture'

import { closeTestStores, createStore, testState } from '../../persistence/persistence-test-harness'
import { AutomationService } from '../../automations/automation-service'
import type { BotWorkRuntime } from '../../bots/work/bot-work-runtime'
import {
  installStartupControl,
  startupControlState,
  startupSuspendsAutomationLaunches
} from './startup-side-effects'
import { primeStartupControl } from './startup-control-precheck'
import {
  issueVerifiedRelease,
  verifyIssuedRelease,
  cancelVerifiedSuspension
} from './release-issuance'
import { createRecoveryTestScene, seedProfileDatabase } from './data-recovery.test-fixture'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import {
  installStartupWorkerFixture,
  suspendScene,
  primeScene
} from './startup-control.test-fixture'

vi.mock('../../system/system-boot', () => ({
  readSystemBootId: () => Promise.resolve('boot-test')
}))

installStartupWorkerFixture()
let scene: ReturnType<typeof createRecoveryTestScene>
beforeEach(() => {
  scene = createRecoveryTestScene()
  testState.dir = join(scene.root, 'runtime-store')
  scene.writeUserData('orca-data.json', '{"automationRuns":[]}')
})
afterEach(async () => {
  await closeTestStores()
  scene.cleanup()
})
async function issue() {
  const input = await suspendScene(scene)
  const issued = await issueVerifiedRelease({ ...input, businessChecksPassed: true })
  if (!issued.ok) {
    throw new Error(issued.detail)
  }
  expect((await verifyIssuedRelease(input)).ok).toBe(true)
  return input
}
function hookServer(): { server: AgentHookServer; taken: string[] } {
  const server = new AgentHookServer()
  const taken: string[] = []
  const takeRebootedTurns = server.takeRebootedTurns.bind(server)
  server.takeRebootedTurns = (boot: string) => {
    taken.push(boot)
    return takeRebootedTurns(boot)
  }
  return { server, taken }
}

function provider(): { probePtyLiveness(id: string): Promise<boolean | null>; probed: string[] } {
  const probed: string[] = []
  return {
    probePtyLiveness: async (id) => {
      probed.push(id)
      return false
    },
    probed
  }
}

function botWorkRuntime(): BotWorkRuntime {
  const { runtime } = setupLayoutOwnerRuntime()
  return Object.assign(runtime, {
    linkStore: () => null,
    showManagedTerminalWorkspace: async () => ({
      displayName: 'wt',
      branch: 'feat',
      head: 'sha-1',
      linkedPR: null,
      suppressedGitHubPR: null
    })
  })
}

function botItemsDeps(): BotItemsHostDeps {
  return {
    workRuntime: botWorkRuntime(),
    db: {
      items: () => {
        throw new Error('should not open a store')
      },
      dispose: () => {}
    },
    bots: () => [],
    githubCache: () => ({ pr: {}, issue: {} }),
    automations: () => [],
    chatTitle: () => null,
    chatExists: () => true,
    chatRoot: (id) => id,
    threadChats: () => [],
    automationRunChat: () => false,
    notify: () => {},
    sendMail: async () => true
  }
}

async function countStartupActions() {
  const { runtime } = setupLayoutOwnerRuntime()
  const store = createStore()
  const hooks = hookServer()
  const bot = new BotItemsHost(botItemsDeps())
  let botReads = 0
  bot.existingStore = async () => {
    botReads++
    return null
  }
  let catchUpReads = 0
  const runs = store.parts.automations.listAutomationRuns.bind(store.parts.automations)
  const countedRuns: typeof runs = (automationId) => {
    catchUpReads++
    return runs(automationId)
  }
  store.parts.automations.listAutomationRuns = countedRuns
  const service = new AutomationService(store, {
    shouldSuspendAutomationLaunches: startupSuspendsAutomationLaunches
  })
  let waits = 0
  runtime.parts.orchestration.startupWorkerAuthority.wait = async () => {
    waits++
  }
  try {
    service.start()
    bot.startRecovery()
    await scheduleRebootRecovery(runtime, store, hooks.server, provider())
    await recoverRebootedTerminalTurns(
      {
        runtime,
        store: {
          getRepo: () => null,
          getWorktreeMeta: () => undefined,
          getFolderWorkspace: () => undefined,
          getProjectGroups: () => [],
          getSettings: () => ({ nativeChatResumeWorkOnRestart: true })
        },
        probe: async () => false
      },
      []
    )
    return { catchUpReads, botReads, rebootReads: hooks.taken.length, waits }
  } finally {
    service.stop()
    bot.dispose()
    await closeTestStores()
  }
}
const blocked = { catchUpReads: 0, botReads: 0, rebootReads: 0, waits: 0 }

const allowed = { catchUpReads: 1, botReads: 1, rebootReads: 1, waits: 1 }
describe('startup action counts', () => {
  it('keeps owed item mail pending until the suspension is cancelled', async () => {
    const profile = vi.spyOn(profilePaths, 'getProfileUserDataPath').mockReturnValue(scene.root)
    const items = BotItemsStore.open(botItemsStoreFile(scene.root))
    const sent: string[] = []
    const delivered = Promise.withResolvers<void>()
    const host = new BotItemsHost({
      ...botItemsDeps(),
      db: { items: () => memoryBotItemsRemote(items), dispose: () => {} },
      sendMail: async (mail) => {
        sent.push(...mail.changes.map(({ item }) => item.uid))
        delivered.resolve()
        return true
      }
    })
    try {
      const { uid } = items.add(
        {
          ownerBotId: 'bot',
          chatId: 'chat',
          source: { kind: 'home', title: null },
          title: 'Pending',
          status: 'working',
          links: []
        },
        { kind: 'bot', botId: 'bot', chatId: 'chat' }
      )
      items.ownerComment(uid, 'pending', { kind: 'owner' })
      const input = await suspendScene(scene)
      await primeScene(scene)
      host.startRecovery()
      expect((await cancelVerifiedSuspension(input)).ok).toBe(true)
      await primeScene(scene)
      expect(sent).toEqual([])
      const pending = items.owedMail(0).mails.flatMap((mail) => mail.changes)
      expect(pending.map(({ item }) => item.uid)).toEqual([uid])
      host.startRecovery()
      await delivered.promise
      await host.sendOwedMail()
      expect(sent).toEqual([uid])
      expect(items.owedMail(0).mails).toEqual([])
    } finally {
      host.dispose()
      items.dispose()
      profile.mockRestore()
    }
  })

  it('rejects a mismatched root and never resurrects a stale reader after an I/O failure', async () => {
    const input = await issue()
    const previous = await primeScene(scene)
    installStartupControl(previous, scene.userDataPath)
    expect(await countStartupActions()).toEqual(blocked)
    const failed = await primeStartupControl(
      {
        ...scene.fs,
        lstat: async () => {
          throw new Error('EACCES')
        }
      },
      scene.recoveryRoot,
      input
    )
    installStartupControl(failed, scene.recoveryRoot)
    installStartupControl(previous, scene.recoveryRoot)
    expect(await countStartupActions()).toEqual(blocked)
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(allowed)
  })

  it('blocks incomplete writes, orphaned controls and unreadable recovery data', async () => {
    const journal = join(scene.recoveryRoot, 'recovery-state.json')
    writeFileSync(journal, '{')
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
    unlinkSync(journal)
    mkdirSync(join(scene.recoveryRoot, 'orcab-suspension-release.json'))
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
  })

  it('rechecks a non-active profile whose new pending run is only in its WAL', async () => {
    seedProfileDatabase(scene).close()
    const second = join(scene.userDataPath, 'profiles', 'profile-b')
    mkdirSync(second)
    const path = join(second, 'profile-state.db')
    const { db } = openProfileStateDatabase(path, 'profile-b')
    try {
      const save = (status: string) =>
        importProfileStateJson(
          db,
          JSON.stringify({
            automationRuns: [{ id: 'run-b', automationId: 'scheduled-b', status }]
          })
        )
      save('completed')
      const input = await issue()
      await primeScene(scene)
      expect(await countStartupActions()).toEqual(allowed)
      const original = readFileSync(path)
      save('pending')
      expect(statSync(`${path}-wal`).size).toBeGreaterThan(0)
      expect(readFileSync(path).equals(original)).toBe(true)
      expect((await verifyIssuedRelease(input)).ok).toBe(false)
      await primeScene(scene)
      expect(await countStartupActions()).toEqual(blocked)
    } finally {
      db.close()
    }
  })

  it('does not trust a forged evidence body or a conflicting journal', async () => {
    await issue()
    const evidence = join(scene.recoveryRoot, 'orcab-no-pending-replay.json')
    const original = readFileSync(evidence, 'utf8')
    writeFileSync(evidence, JSON.stringify({ ...JSON.parse(original), facts: [] }))
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
    writeFileSync(evidence, original)
    writeFileSync(
      join(scene.recoveryRoot, 'recovery-state.json'),
      JSON.stringify({ operationId: 'other', step: 'done', result: 'succeeded' })
    )
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
  })

  it('does not start work when a pending run appears after issuance', async () => {
    const input = await issue()
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(allowed)
    scene.writeUserData('orca-data.json', '{"automationRuns":[{"status":"pending"}]}')
    expect((await verifyIssuedRelease(input)).ok).toBe(false)
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
    expect(startupControlState().evidenceVerified).toBe(false)
  })

  it('does not start work with a truncated sentinel or missing sentinel and unfinished operation', async () => {
    await suspendScene(scene)
    const path = join(scene.recoveryRoot, 'orcab-suspension.json')
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
    writeFileSync(path, '{')
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
    unlinkSync(path)
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
  })

  it('withholds work until verification completes, including on a fresh start', async () => {
    expect(await countStartupActions()).toEqual(blocked)
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(allowed)
    await suspendScene(scene)
    const pending = primeScene(scene)
    expect(await countStartupActions()).toEqual(blocked)
    await pending
    expect(await countStartupActions()).toEqual(blocked)
  })

  it('admits a verified cancellation and rejects use of its token for completion', async () => {
    const input = await suspendScene(scene)
    expect((await cancelVerifiedSuspension(input)).ok).toBe(true)
    expect((await issueVerifiedRelease({ ...input, businessChecksPassed: true })).ok).toBe(false)
    await primeScene(scene)
    expect(await countStartupActions()).toEqual(allowed)
  })

  it('binds evidence to the actual running build and the current operation', async () => {
    await issue()
    await primeScene(scene, '1.4.322-b2')
    expect(await countStartupActions()).toEqual(blocked)
    const record = join(scene.recoveryRoot, 'orcab-operation.json')
    const original = JSON.parse(readFileSync(record, 'utf8'))
    for (const change of [
      { operationId: 'other' },
      { token: 'other' },
      { expectedBuildId: 'sentinel-v1' }
    ]) {
      writeFileSync(record, JSON.stringify({ ...original, ...change }))
      await primeScene(scene)
      expect(await countStartupActions()).toEqual(blocked)
    }
  })
})
