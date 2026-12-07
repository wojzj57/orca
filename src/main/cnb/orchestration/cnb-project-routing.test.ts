import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Repo } from '../../../shared/repository/repo-types'
import type {
  GlobalWindowsRuntimeDefault,
  LocalWindowsRuntimePreference
} from '../../../shared/execution-host/project-runtime-preference'
import type { CnbSourceProject } from '../../../shared/cnb/identity/cnb-source-project'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import type { CnbOrchestratorDeps } from './cnb-orchestrator-support'
import {
  revalidateProject,
  resolveProject,
  resolveProjectRow,
  resolveProjectForCommand
} from './cnb-orchestrator-support'
import { readCurrentCnbRepository } from './cnb-current-repository'
import { CnbSessionOrchestrator } from './cnb-session-orchestrator'
import { CNB_CLI_ARTIFACTS } from '../../../shared/cnb/contracts/cnb-cli-contract'

describe('CNB project routing', () => {
  const localRow: Repo = {
    id: 'same-id',
    path: 'C:\\local',
    displayName: 'local',
    badgeColor: 'blue',
    addedAt: 0,
    kind: 'git',
    gitRemoteIdentity: {
      canonicalKey: 'cnb.cool/team/local',
      remoteName: 'origin',
      remoteUrl: 'https://cnb.cool/team/local'
    }
  }
  const sshRow: Repo = {
    ...localRow,
    path: '/srv/remote',
    executionHostId: 'ssh:server',
    gitRemoteIdentity: {
      canonicalKey: 'cnb.cool/team/remote',
      remoteName: 'origin',
      remoteUrl: 'https://cnb.cool/team/remote'
    }
  }

  type RouteProject = {
    id: string
    sourceRepoIds: string[]
    localWindowsRuntimePreference?: LocalWindowsRuntimePreference
  }

  function testStore(
    rows: Repo[],
    projects: RouteProject[] = [],
    localWindowsRuntimeDefault: GlobalWindowsRuntimeDefault = { kind: 'windows-host' }
  ): RuntimeStore {
    const store = {
      getRepos: () => rows,
      getProjects: () => projects,
      getSettings: () => ({ localWindowsRuntimeDefault })
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: routing tests call only these three store readers; no unrelated RuntimeStore method is reached.
    return store as RuntimeStore
  }

  function deps(rows: Repo[], paired = false): CnbOrchestratorDeps {
    return {
      store: testStore(rows),
      resolveCliCandidate: async () => null,
      endpointIsEnvironment: () => paired,
      readCurrentRepository: async (repo) => ({
        host: 'cnb.cool',
        path: repo === sshRow ? 'team/remote' : 'team/local'
      })
    }
  }

  it('selects the host-qualified registration when two hosts share a repository id', async () => {
    const project: CnbSourceProject = {
      repoId: 'same-id',
      authority: { endpoint: { kind: 'self' }, at: 'ssh:server' }
    }
    const resolved = await resolveProjectForCommand(deps([localRow, sshRow]), project)
    expect(resolved.repo).toBe(sshRow)
    expect(resolved.repository.path).toBe('team/remote')
    expect(resolved.identityKey).toBe('ssh:server\0same-id')
  })

  it('accepts an environment reference only through a paired runtime caller', () => {
    const project: CnbSourceProject = {
      repoId: 'same-id',
      authority: { endpoint: { kind: 'environment', environmentId: 'client-id' }, at: 'local' }
    }
    expect(resolveProject(deps([localRow], true), project).repo).toBe(localRow)
    expect(() => resolveProject(deps([localRow], false), project)).toThrowError(
      'cnb_target_unavailable'
    )
  })

  it('observes each CLI login state without reusing an earlier authenticated result', async () => {
    let signedIn = true
    const dependency: CnbOrchestratorDeps = {
      ...deps([localRow]),
      resolveCliEligibility: async () => ({
        ok: true,
        identity: {
          executablePath: 'cnb',
          signature: 'test',
          sha256: 'test',
          artifact: CNB_CLI_ARTIFACTS[0]
        }
      }),
      runCommand: async <T>() => {
        if (!signedIn) {
          return { ok: false, code: 'cnb_login_required' }
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this test requests only the profile operation, whose result is the profile shape below.
        return { ok: true, value: { userId: 'user-1', username: 'alice' } as T }
      }
    }
    const project: CnbSourceProject = {
      repoId: localRow.id,
      authority: { endpoint: { kind: 'self' }, at: 'local' }
    }
    const orchestrator = new CnbSessionOrchestrator(dependency)
    expect(
      (await orchestrator.getRepositorySession({ project, force: true }))?.authentication
    ).toEqual({
      state: 'signed-in',
      user: { userId: 'user-1', username: 'alice' }
    })
    signedIn = false
    expect(
      (await orchestrator.getRepositorySession({ project, force: true }))?.authentication
    ).toEqual({
      state: 'unavailable',
      code: 'cnb_login_required'
    })
  })

  it('rejects a result when the current remote changes during a CLI call', async () => {
    let currentRemote = 'team/local'
    const dependency: CnbOrchestratorDeps = {
      ...deps([localRow]),
      readCurrentRepository: async () => ({ host: 'cnb.cool', path: currentRemote })
    }
    const project: CnbSourceProject = {
      repoId: 'same-id',
      authority: { endpoint: { kind: 'self' }, at: 'local' }
    }
    const snapshot = await resolveProjectForCommand(dependency, project)
    currentRemote = 'team/new'
    await expect(revalidateProject(dependency, project, snapshot)).rejects.toThrowError(
      'cnb_project_changed'
    )
  })

  it('reads and rechecks the live Git remote instead of the cached repository URL', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orca-cnb-routing-'))
    try {
      execFileSync('git', ['init', '-q', directory])
      execFileSync('git', ['-C', directory, 'remote', 'add', 'origin', 'https://cnb.cool/team/old'])
      const row: Repo = {
        ...localRow,
        path: directory,
        gitRemoteIdentity: {
          canonicalKey: 'cnb.cool/team/stale',
          remoteName: 'origin',
          remoteUrl: 'https://cnb.cool/team/stale'
        }
      }
      const project: CnbSourceProject = {
        repoId: row.id,
        authority: { endpoint: { kind: 'self' }, at: 'local' }
      }
      const dependency = { ...deps([row]), readCurrentRepository: undefined }
      const snapshot = await resolveProjectForCommand(dependency, project)
      expect(snapshot.repository.path).toBe('team/old')
      execFileSync('git', [
        '-C',
        directory,
        'remote',
        'set-url',
        'origin',
        'https://cnb.cool/team/new'
      ])
      await expect(revalidateProject(dependency, project, snapshot)).rejects.toThrowError(
        'cnb_project_changed'
      )
    } finally {
      const target = resolve(directory)
      if (
        target.startsWith(`${resolve(tmpdir())}\\`) ||
        target.startsWith(`${resolve(tmpdir())}/`)
      ) {
        rmSync(target, { recursive: true, force: true })
      }
    }
  })

  it('does not probe local Git for a repository whose catalog host is uncertain', async () => {
    const row: Repo = {
      ...localRow,
      executionHostId: 'runtime:unresolved-owner',
      path: process.cwd()
    }
    expect(await readCurrentCnbRepository(deps([row]).store, row)).toBe('unavailable')
  })

  it.runIf(process.platform === 'win32')('runs CNB in WSL even when Git uses Windows', () => {
    const row = { ...localRow, id: 'wsl-repo' }
    const store = testStore(
      [row],
      [
        {
          id: 'project',
          sourceRepoIds: ['wsl-repo'],
          localWindowsRuntimePreference: { kind: 'wsl', distro: 'Ubuntu', git: 'windows-host' }
        }
      ]
    )
    const resolved = resolveProject(
      { ...deps([row]), store },
      {
        repoId: row.id,
        authority: { endpoint: { kind: 'self' }, at: 'local' }
      }
    )
    expect(resolved.location).toEqual({ kind: 'wsl', distro: 'Ubuntu' })
  })

  it.runIf(process.platform === 'win32')('infers the CNB distro from a WSL share path', () => {
    const row = { ...localRow, path: '\\\\wsl$\\Debian\\home\\me\\repo' }
    const store = testStore([row])
    expect(
      resolveProject(
        { ...deps([row]), store },
        { repoId: row.id, authority: { endpoint: { kind: 'self' }, at: 'local' } }
      ).location
    ).toEqual({ kind: 'wsl', distro: 'Debian' })
  })

  it.runIf(process.platform === 'win32')(
    'can identify a project row while its WSL runtime needs repair',
    () => {
      const store = testStore([localRow], [], { kind: 'wsl', distro: null })
      const dependency = { ...deps([localRow]), store }
      const project: CnbSourceProject = {
        repoId: localRow.id,
        authority: { endpoint: { kind: 'self' }, at: 'local' }
      }
      expect(resolveProjectRow(dependency, project)).toBe(localRow)
      expect(() => resolveProject(dependency, project)).toThrowError('cnb_target_unavailable')
    }
  )
})
