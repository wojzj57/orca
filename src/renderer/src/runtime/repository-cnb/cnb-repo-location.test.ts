import { expect, it, vi } from 'vitest'
import { cnbLocationForRepo, cnbTargetForRepo } from './cnb-repo-location'
import type { Project } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { adoptEndpointProjectCatalog } from '../../../../shared/project/catalog/endpoint-catalog-adoption'
import { mergeFetchedHostProjectCatalog } from '../../../../shared/project/catalog/project-compatibility-host-merge'
import { projectHostSetupProjectionFromRepos } from '../../../../shared/project/host-setup/project-host-setup-projection'
import {
  type ProjectCatalogRows,
  getReposById,
  mergeUpdatedProjectCompatibilityProject
} from '../../../../shared/project/catalog/project-compatibility-merge'

vi.mock('@/app-shell/platform/renderer-app-platform', () => ({
  getRendererAppPlatform: () => 'win32'
}))
vi.mock('@/runtime/hosts/preflight/local-preflight-context-cache', () => ({
  getCachedLocalProjectRuntimeWslContext: () => ({
    wslAvailable: true,
    availableWslDistros: ['Ubuntu']
  })
}))

const project: Project = {
  id: 'repo',
  displayName: 'Repository',
  badgeColor: '',
  sourceRepoIds: [],
  createdAt: 0,
  updatedAt: 0
}
const repo: Repo = {
  id: 'repo',
  path: '\\\\wsl.localhost\\Ubuntu\\home\\user\\repo',
  displayName: 'Repository',
  badgeColor: '',
  addedAt: 0
}

it('uses the UNC checkout distro when its registered project has no saved runtime', () => {
  expect(
    cnbLocationForRepo(repo, { kind: 'local' }, { projects: [project], settings: null })
  ).toEqual({ kind: 'wsl', distro: 'Ubuntu' })
})

it('keeps the explicit WSL account for a Windows-drive project', () => {
  const configured: Project = {
    ...project,
    localWindowsRuntimePreference: { kind: 'wsl', distro: 'Ubuntu', git: 'windows-host' }
  }
  expect(
    cnbLocationForRepo(
      { ...repo, path: 'D:\\projects\\repo' },
      { kind: 'local' },
      { projects: [configured], settings: null }
    )
  ).toEqual({ kind: 'wsl', distro: 'Ubuntu' })
})

it('keeps local Windows runtime authority when the same CNB project is fetched from a paired WSL host', () => {
  const local: Repo = {
    ...repo,
    id: 'desktop-devtool',
    path: 'D:/projects/devtool',
    gitRemoteIdentity: {
      canonicalKey: 'cnb.cool/team/devtool',
      remoteName: 'origin',
      remoteUrl: 'https://cnb.cool/team/devtool.git'
    }
  }
  const server: Repo = { ...local, id: 'server-devtool', path: 'D:/server/devtool' }
  const paired: Repo = { ...server, executionHostId: 'runtime:paired' }
  const localCatalog = projectHostSetupProjectionFromRepos([local])
  const serverCatalog = projectHostSetupProjectionFromRepos([server])
  const serverProject: Project = {
    ...serverCatalog.projects[0]!,
    localWindowsRuntimePreference: { kind: 'wsl', distro: 'Ubuntu', git: 'windows-host' }
  }
  const pairedCatalog = adoptEndpointProjectCatalog(
    { kind: 'environment', environmentId: 'paired' },
    [serverProject],
    serverCatalog.setups
  )
  const empty: ProjectCatalogRows = { projects: [], projectHostSetups: [] }
  const refresh = (
    host: 'local' | 'runtime:paired',
    previous = empty,
    repos: Repo[] = [local, paired]
  ) =>
    mergeFetchedHostProjectCatalog({
      previous,
      fetched: host === 'local' ? localCatalog : pairedCatalog,
      repos,
      hostId: host
    })
  const fromPair = refresh('runtime:paired', empty, [paired])
  expect(fromPair.projects[0]).not.toHaveProperty('localWindowsRuntimePreference')

  for (const rows of [
    refresh('runtime:paired', refresh('local', empty, [local])),
    refresh('local', fromPair)
  ]) {
    const state = { projects: [...rows.projects], settings: null }
    expect(rows.projects).toHaveLength(1)
    expect(new Set(rows.projects[0]?.sourceRepoIds)).toEqual(new Set([local.id, paired.id]))
    expect(cnbTargetForRepo(local, state)?.location).toEqual({ kind: 'native' })
    expect(cnbTargetForRepo(paired, state)).toMatchObject({
      location: { kind: 'environment', environmentId: 'paired' },
      project: { repoId: paired.id }
    })
  }
  const mergedAfterRemoteUpdate = mergeUpdatedProjectCompatibilityProject(
    localCatalog.projects[0]!,
    serverProject,
    { localWindowsRuntimePreference: serverProject.localWindowsRuntimePreference },
    getReposById([local, paired]),
    false
  )
  expect(mergedAfterRemoteUpdate).not.toHaveProperty('localWindowsRuntimePreference')
  expect(new Set(mergedAfterRemoteUpdate.sourceRepoIds)).toEqual(new Set([local.id, paired.id]))

  const serverOwnRows = mergeFetchedHostProjectCatalog({
    previous: empty,
    fetched: { ...serverCatalog, projects: [serverProject] },
    repos: [server],
    hostId: 'local'
  })
  expect(
    cnbTargetForRepo(server, { projects: [...serverOwnRows.projects], settings: null })?.location
  ).toEqual({ kind: 'wsl', distro: 'Ubuntu' })
})
