import { runProcess } from '@orca/process-host'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Repo } from '#shared/repository/repo-types'
import type { CnbCliLocation } from '#shared/cnb/contracts/cnb-cli-contract'
import { eraseRpcMethods, type RpcContext } from '../../../core'
import { CNB_METHODS } from './cnb-methods'

vi.mock('../../../../../cnb/execution/cnb-platform-commands', () => ({
  runCnbPlatformRead: async ({ location }: { location: CnbCliLocation }) => ({
    ok: true,
    value: {
      items: [{ title: location.kind === 'wsl' ? location.distro : 'native' }],
      hasMore: false
    }
  })
}))

it('uses the paired project runtime despite Windows Git and refuses caller-supplied conflicting targets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-cnb-platform-project-'))
  try {
    const git = async (args: string[]) => {
      const result = await runProcess({ program: 'git', args, cwd: directory })
      expect(result.code, result.stderr).toBe(0)
    }
    await git(['init', '--quiet'])
    await git(['remote', 'add', 'origin', 'https://cnb.cool/team/registered.git'])
    const repo: Repo = {
      id: 'registered',
      path: directory,
      displayName: 'registered',
      badgeColor: 'blue',
      addedAt: 0
    }
    const context: RpcContext = {
      callerScope: { kind: 'runtime-paired', grants: [] },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler only reads this runtime's repository and runtime-settings stores.
      runtime: {
        parts: {
          host: {
            requireStore: () => ({
              getRepos: () => [repo],
              getProjects: () => [
                {
                  id: 'project',
                  sourceRepoIds: [repo.id],
                  localWindowsRuntimePreference: {
                    kind: 'wsl',
                    distro: 'Ubuntu',
                    git: 'windows-host'
                  }
                }
              ],
              getSettings: () => ({ localWindowsRuntimeDefault: { kind: 'windows-host' } })
            })
          }
        }
      } as unknown as RpcContext['runtime']
    }
    const method = eraseRpcMethods(CNB_METHODS).find(
      (candidate) => candidate.name === 'cnb.readIssues'
    )
    if (!method?.params || 'stream' in method) {
      throw new Error('Missing CNB issues method')
    }
    const schema = method.params
    const read = async (input: unknown) => method.handler(schema.parse(input), context)
    const location = { kind: 'environment', environmentId: 'paired' }
    const repository = { host: 'cnb.cool', path: 'team/registered' }
    const project = { repoId: repo.id, authority: { endpoint: location, at: 'local' } }

    await expect(read({ location, repository, project })).resolves.toMatchObject({
      items: [{ title: process.platform === 'win32' ? 'Ubuntu' : 'native' }]
    })
    await expect(read({ location, repository })).resolves.toMatchObject({
      items: [{ title: 'native' }]
    })
    const wrongDistro = { ...location, kind: 'environment-wsl', distro: 'Other' }
    await expect(read({ location: wrongDistro, repository })).rejects.toThrow('require a project')
    await expect(read({ location: wrongDistro, repository, project })).rejects.toMatchObject({
      code: 'cnb_target_unavailable'
    })
    await expect(
      read({ location, repository: { ...repository, path: 'team/unregistered' }, project })
    ).rejects.toMatchObject({ code: 'cnb_project_changed' })
    await expect(
      read({ location: { ...location, environmentId: 'different' }, repository, project })
    ).rejects.toThrow('CNB project belongs to another runtime')
    repo.executionHostId = 'runtime:other'
    await expect(read({ location, repository, project })).rejects.toMatchObject({
      code: 'cnb_target_unavailable'
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
