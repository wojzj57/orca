import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { initDataPath } from '../../persistence/loading-store/user-data-path'
import { AgentHookServer } from '../../agent-hooks/server/agent-hook-server'
import { scheduleRebootRecovery } from '../../startup/pty-startup/reboot-recovery'
import { recoverRebootedTerminalTurns } from '../../runtime/terminal/recovery/rebooted-terminal-turns'
import { BotItemsHost, type BotItemsHostDeps } from '../../bots/bot-items-runtime'
import { setupLayoutOwnerRuntime } from '../../runtime/terminal/layout/orca-runtime-layout-owner-start-fixture'
import { createStore } from '../../persistence/persistence-test-harness'
import type { Store } from '../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotWorkRuntime } from '../../bots/bot-work-runtime'
import { suspensionEvidenceHash } from './suspension'
import { SENTINEL_PROTOCOL_V1 } from './startup-suspension'
import {
  startupControlState,
  installStartupControl,
  resetStartupControlForTests
} from './startup-side-effects'
import { primeStartupControl } from './startup-control-precheck'
import { issueVerifiedRelease } from './release-issuance'
import { createLocalRecoveryFs } from './local-recovery-fs'

vi.mock('../../system/system-boot', () => ({
  readSystemBootId: () => Promise.resolve('boot-test')
}))

const directories: string[] = []
afterEach(() => {
  resetStartupControlForTests()
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function roots(): { root: string; userDataPath: string; recoveryRoot: string; orcaHome: string } {
  const base = mkdtempSync(join(tmpdir(), 'orcab-v14320-integration-'))
  directories.push(base)
  const userDataPath = join(base, 'userData')
  const recoveryRoot = join(base, 'recovery')
  const orcaHome = join(base, 'orcaHome')
  for (const dir of [userDataPath, recoveryRoot, orcaHome]) {
    mkdirSync(dir, { recursive: true })
  }
  return { root: base, userDataPath, recoveryRoot, orcaHome }
}

function install(root: string): void {
  installFakeAppEnvironment({ getPath: () => root })
  initDataPath()
}

function sentinel(recoveryRoot: string, buildId = 'orcab-target'): void {
  writeFileSync(
    join(recoveryRoot, 'orcab-suspension.json'),
    JSON.stringify({
      version: 1,
      token: 'token-1',
      buildId,
      protocol: SENTINEL_PROTOCOL_V1,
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

async function prime(recoveryRoot: string): Promise<void> {
  installStartupControl(
    await primeStartupControl(createLocalRecoveryFs(), recoveryRoot),
    recoveryRoot
  )
}

async function formalRelease(r: ReturnType<typeof roots>): Promise<void> {
  const issued = await issueVerifiedRelease({
    userDataPath: r.userDataPath,
    recoveryRoot: r.recoveryRoot,
    orcaHome: r.orcaHome,
    businessChecksPassed: true
  })
  if (!issued.ok) {
    throw new Error(issued.detail)
  }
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

function runtimeFixture(): { runtime: OrcaRuntimeService; store: Store } {
  const { runtime } = setupLayoutOwnerRuntime()
  return { runtime, store: createStore() }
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

describe('v1.4.320 real replay-capable entry points', () => {
  it('does not take rebooted turns or probe PTYs while suspended', async () => {
    const r = roots()
    install(r.root)
    sentinel(r.recoveryRoot)
    await prime(r.recoveryRoot)
    const hooks = hookServer()
    const pty = provider()
    const { runtime, store } = runtimeFixture()
    await scheduleRebootRecovery(runtime, store, hooks.server, pty)
    expect(hooks.taken).toEqual([])
    expect(pty.probed).toEqual([])
    expect(startupControlState(r.recoveryRoot).explicitRelease).toBe(false)
  })

  it('takes rebooted turns again after the formal release API', async () => {
    const r = roots()
    install(r.root)
    sentinel(r.recoveryRoot)
    await formalRelease(r)
    await prime(r.recoveryRoot)
    const hooks = hookServer()
    const { runtime, store } = runtimeFixture()
    await scheduleRebootRecovery(runtime, store, hooks.server, provider())
    expect(hooks.taken.length).toBe(1)
    expect(startupControlState(r.recoveryRoot).evidenceVerified).toBe(true)
  })

  it('returns before waiting on startup worker authority while suspended', async () => {
    const r = roots()
    install(r.root)
    sentinel(r.recoveryRoot)
    await prime(r.recoveryRoot)
    let waited = false
    const { runtime } = runtimeFixture()
    runtime.startupWorkerAuthority.wait = async () => {
      waited = true
    }
    const host: Parameters<typeof recoverRebootedTerminalTurns>[0] = {
      runtime,
      store: {
        getRepo: () => null,
        getWorktreeMeta: () => undefined,
        getFolderWorkspace: () => undefined,
        getProjectGroups: () => [],
        getSettings: () => ({ nativeChatResumeWorkOnRestart: true })
      },
      probe: async () => false
    }
    await recoverRebootedTerminalTurns(host, [])
    expect(waited).toBe(false)
  })

  it('does not start owed-mail recovery on a suspended BotItemsHost', async () => {
    const r = roots()
    install(r.root)
    sentinel(r.recoveryRoot)
    await prime(r.recoveryRoot)
    const host = new BotItemsHost(botItemsDeps())
    expect(() => host.startRecovery()).not.toThrow()
    expect(existsSync(join(r.userDataPath, 'bot-items.sqlite'))).toBe(false)
  })

  it('normal startup still reaches reboot recovery', async () => {
    const r = roots()
    install(r.root)
    await prime(r.recoveryRoot)
    const hooks = hookServer()
    const { runtime, store } = runtimeFixture()
    await scheduleRebootRecovery(runtime, store, hooks.server, provider())
    expect(hooks.taken.length).toBe(1)
  })

  it('keeps sentinel, evidence and release outside userData', async () => {
    const r = roots()
    install(r.root)
    sentinel(r.recoveryRoot)
    await formalRelease(r)
    expect(existsSync(join(r.recoveryRoot, 'orcab-suspension.json'))).toBe(true)
    expect(existsSync(join(r.recoveryRoot, 'orcab-no-pending-replay.json'))).toBe(true)
    expect(existsSync(join(r.recoveryRoot, 'orcab-suspension-release.json'))).toBe(true)
    expect(existsSync(join(r.userDataPath, 'orcab-suspension.json'))).toBe(false)
    expect(existsSync(join(r.userDataPath, 'orcab-suspension-release.json'))).toBe(false)
  })
})
