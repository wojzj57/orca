import { expect, it } from 'vitest'
import type { Repo } from '#shared/repository/repo-types'
import { eraseRpcMethods, type RpcContext } from '../../../core'
import { CNB_METHODS } from './cnb-methods'

it('resolves a paired project account from its owning runtime without a Git remote and rejects SSH rows', async () => {
  const repo: Repo = {
    id: 'registered',
    path: 'C:\\projects\\registered',
    displayName: 'registered',
    badgeColor: 'blue',
    addedAt: 0
  }
  const context: RpcContext = {
    callerScope: { kind: 'runtime-paired', grants: [] },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this handler only reads this runtime's repository and runtime-settings stores.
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
    (candidate) => candidate.name === 'cnb.getProjectAccountLocation'
  )
  if (!method?.params || 'stream' in method) {
    throw new Error('Missing CNB project account location method')
  }
  const schema = method.params
  const read = async (input: unknown) => method.handler(schema.parse(input), context)
  const endpoint = { kind: 'environment', environmentId: 'paired' }
  const project = { repoId: repo.id, authority: { endpoint, at: 'local' } }

  await expect(read({ project })).resolves.toEqual(
    process.platform === 'win32' ? { kind: 'wsl', distro: 'Ubuntu' } : { kind: 'native' }
  )
  await expect(
    read({ project: { ...project, authority: { endpoint: { kind: 'self' }, at: 'local' } } })
  ).rejects.toMatchObject({ code: 'cnb_target_unavailable' })

  repo.executionHostId = 'ssh:target'
  await expect(
    read({ project: { ...project, authority: { endpoint, at: 'ssh:target' } } })
  ).rejects.toMatchObject({ code: 'cnb_target_unavailable' })

  repo.executionHostId = 'runtime:paired'
  repo.connectionId = 'target'
  await expect(
    read({ project: { ...project, authority: { endpoint, at: 'ssh:target' } } })
  ).rejects.toMatchObject({ code: 'cnb_target_unavailable' })
})
