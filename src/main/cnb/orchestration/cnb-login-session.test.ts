import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import type { CnbSourceProject } from '../../../shared/cnb/identity/cnb-source-project'
import { CNB_CLI_ARTIFACTS } from '../../../shared/cnb/contracts/cnb-cli-contract'
import type { CnbOrchestratorDeps } from './cnb-orchestrator-support'
import { CnbSessionOrchestrator } from './cnb-session-orchestrator'

describe('CNB login ownership', () => {
  it('keeps one login per runtime location, aborts it with its caller, and releases its slot', async () => {
    const repo: Repo = {
      id: 'repo',
      path: 'C:\\repo',
      displayName: 'repo',
      badgeColor: 'blue',
      addedAt: 0,
      kind: 'git',
      gitRemoteIdentity: {
        canonicalKey: 'cnb.cool/team/repo',
        remoteName: 'origin',
        remoteUrl: 'https://cnb.cool/team/repo'
      }
    }
    const readers = {
      getRepos: () => [repo],
      getProjects: () => [],
      getSettings: () => ({ localWindowsRuntimeDefault: { kind: 'windows-host' as const } })
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the orchestrator uses only these RuntimeStore readers.
    const store = readers as unknown as RuntimeStore
    let loginStatus: 'cnb_login_required' | 'cnb_forbidden' | 'signed-in' = 'cnb_login_required'
    const deps: CnbOrchestratorDeps = {
      store,
      resolveCliCandidate: async () => null,
      resolveCliEligibility: async () => ({
        ok: true,
        identity: {
          executablePath: 'cnb',
          signature: 'test',
          sha256: 'test',
          artifact: CNB_CLI_ARTIFACTS[0]
        }
      }),
      endpointIsEnvironment: () => false,
      readCurrentRepository: async () => ({ host: 'cnb.cool', path: 'team/repo' }),
      runCommand: async <T>() => {
        if (loginStatus !== 'signed-in') {
          return { ok: false, code: loginStatus }
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fake returns only the profile shape requested by the orchestrator.
        return { ok: true, value: { userId: 'user-1', username: 'alice' } as T }
      }
    }
    const project: CnbSourceProject = {
      repoId: repo.id,
      authority: { endpoint: { kind: 'self' }, at: 'local' }
    }
    const entered = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let calls = 0
    const runLogin: ConstructorParameters<typeof CnbSessionOrchestrator>[1] = async ({
      signal,
      onAuthorizationUrl
    }) => {
      const index = calls++
      onAuthorizationUrl('https://cnb.cool/oauth2/device/verify?user_code=test')
      entered[index]?.resolve()
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve()
        } else {
          signal?.addEventListener('abort', () => resolve(), { once: true })
        }
      })
      return { ok: false, code: 'cnb_cancelled' }
    }
    const one = new CnbSessionOrchestrator(deps, runLogin)
    const two = new CnbSessionOrchestrator(deps, runLogin)
    const firstStop = new AbortController()
    const firstEvents: unknown[] = []
    const first = one.login(project, (event) => firstEvents.push(event), firstStop.signal)
    await entered[0].promise
    expect(firstEvents).toEqual([
      { kind: 'authorization', url: 'https://cnb.cool/oauth2/device/verify?user_code=test' }
    ])
    await expect(two.login(project, () => {})).rejects.toThrow('cnb_login_in_progress')
    expect(calls).toBe(1)

    firstStop.abort()
    await expect(first).rejects.toThrow()
    const secondStop = new AbortController()
    const second = two.login(project, () => {}, secondStop.signal)
    await entered[1].promise
    expect(calls).toBe(2)
    secondStop.abort()
    await expect(second).rejects.toThrow()

    loginStatus = 'signed-in'
    const alreadySignedIn: unknown[] = []
    await two.login(project, (event) => alreadySignedIn.push(event))
    expect(alreadySignedIn).toEqual([
      {
        kind: 'complete',
        session: {
          location: { kind: 'native' },
          authentication: {
            state: 'signed-in',
            user: { userId: 'user-1', username: 'alice' }
          }
        }
      }
    ])
    expect(calls).toBe(2)

    loginStatus = 'cnb_forbidden'
    await expect(two.login(project, () => {})).rejects.toThrow('cnb_forbidden')
    expect(calls).toBe(2)
  })
})
