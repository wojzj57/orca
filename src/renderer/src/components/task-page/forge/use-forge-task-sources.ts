import { useMemo } from 'react'
import { shallow } from 'zustand/shallow'
import { useAppStore } from '@/store'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { useProviderRuntimeSessionGeneration } from '@/runtime/hosts/observations/provider-runtime-context'
import { cnbRepoReadScopeKey } from '@/runtime/repository-cnb/cnb-repo-location'
import { cnbTasksTarget } from '@/runtime/repository-cnb/cnb-tasks-client'
import {
  readCnbTaskChecks,
  readCnbTaskDetail,
  readCnbTaskPage,
  searchCnbTaskPeople,
  updateCnbTask,
  type CnbTaskFilters
} from '@/runtime/repository-cnb/cnb-forge-task-client'
import {
  readGongfengTaskChecks,
  readGongfengTaskDetail,
  readGongfengTaskPage,
  searchGongfengTaskPeople,
  updateGongfengTask
} from '@/runtime/repository-gongfeng/gongfeng-task-client'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { ForgeTaskProvider } from '../../../../../shared/work-items/forge-task'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import { getGongfengTaskProject } from '../gongfeng/gongfeng-task-project'
import type { ForgeTaskSource } from './use-forge-task-list'

export function useForgeTaskSources(
  model: TaskPageComposerActionsModel,
  provider: ForgeTaskProvider,
  cnbFilters: CnbTaskFilters | undefined
) {
  const projects = useAppStore((state) => state.projects)
  const settings = useAppStore((state) => state.settings)
  const generation = useProviderRuntimeSessionGeneration()
  const { selectedRepos } = model
  const statuses = useAppStoreWithHostStatuses(
    (_state, hosts) =>
      selectedRepos.map((repo) => {
        const host = parseExecutionHostId(getRepoExecutionHostId(repo))
        return host?.kind === 'runtime' ? hosts.get(host.environmentId) : undefined
      }),
    shallow
  )

  return useMemo(() => {
    const sources: ForgeTaskSource[] = []
    const unresolved: Repo[] = []
    const locationState = { projects, settings }
    for (const [index, repo] of selectedRepos.entries()) {
      const status = statuses[index]
      if (provider === 'cnb') {
        const target = cnbTasksTarget(repo, locationState)
        if (!target) {
          unresolved.push(repo)
          continue
        }
        sources.push({
          key: JSON.stringify([generation, cnbRepoReadScopeKey(repo, target, status)]),
          repo,
          readPage: (kind, state, page, pageSize, signal) =>
            readCnbTaskPage(target, kind, state, page, pageSize, signal, cnbFilters),
          readDetail: (item, signal, includeComments) =>
            readCnbTaskDetail(target, item, signal, includeComments),
          readChecks: (item, signal) => readCnbTaskChecks(target, item, signal),
          update: (item, action) => updateCnbTask(target, item, action),
          searchPeople: (item, query) => searchCnbTaskPeople(target, item, query)
        })
        continue
      }

      const project = getGongfengTaskProject(repo)
      if (!project) {
        unresolved.push(repo)
        continue
      }
      const target = project.selector
      sources.push({
        key: JSON.stringify([
          generation,
          project.key,
          status?.snapshot?.pairingRevision,
          status?.connectionGeneration,
          status?.hostContactEpoch,
          status?.snapshot?.transport === 'disconnected'
        ]),
        repo,
        readPage: (kind, state, page, pageSize, signal, manual) =>
          readGongfengTaskPage(target, kind, state, page, pageSize, signal, manual),
        readDetail: (item, signal, includeComments, includeSource) =>
          readGongfengTaskDetail(target, item, signal, includeComments, includeSource),
        readChecks: (item, signal) => readGongfengTaskChecks(target, item, signal),
        update: (item, action) => updateGongfengTask(target, item, action),
        searchPeople: (item, query) => searchGongfengTaskPeople(target, item, query)
      })
    }
    return { sources, unresolved }
  }, [cnbFilters, generation, projects, provider, selectedRepos, settings, statuses])
}
