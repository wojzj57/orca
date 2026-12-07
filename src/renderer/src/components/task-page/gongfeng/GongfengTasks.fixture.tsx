import { defineFixture } from '@/component-fixtures/component-fixture'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { GongfengItemsParams } from '../../../../../shared/rpc-contract/source-control/gongfeng-params'
import TaskPage from '../TaskPage'

function sampleRepo(name: string): Repo {
  const path = `sample/${name}`
  return {
    id: name,
    path: `/repos/${name}`,
    displayName: name,
    badgeColor: '',
    addedAt: 1,
    gitRemoteIdentity: {
      canonicalKey: `git.woa.com/${path}`,
      remoteName: 'origin',
      remoteUrl: `https://git.woa.com/${path}.git`
    }
  }
}

export const paged = defineFixture({
  width: 1100,
  store: {
    repos: [sampleRepo('app'), sampleRepo('docs')],
    taskPageData: { taskSource: 'gongfeng', preselectedRepoId: 'app' }
  },
  setup() {
    const call = window.api.runtime.call
    window.api.runtime.call = async (request) => {
      if (request.method === 'gongfeng.project') {
        const repo =
          request.params && typeof request.params === 'object' && 'repo' in request.params
            ? request.params.repo
            : null
        const result = {
          ok: true,
          value: {
            id: repo === 'id:app' ? 1 : 2,
            path: repo === 'id:app' ? 'sample/app' : 'sample/docs',
            defaultBranch: 'main'
          }
        }
        return { id: 'sample', ok: true, result, _meta: { runtimeId: 'sample' } }
      }
      if (request.method !== 'gongfeng.items') {
        return call(request)
      }
      const { repo, kind, state, page, perPage } = GongfengItemsParams.parse(request.params)
      const all =
        repo === 'id:app' && (state === 'opened' || state === 'all')
          ? Array.from({ length: 31 }, (_, i) => ({
              kind,
              id: 45001 + i,
              iid: 101 + i,
              title: `Change ${i + 1}`,
              state: 'opened',
              url: `https://git.woa.com/sample/app/${kind === 'mr' ? 'merge_requests' : 'issues'}/${101 + i}`
            }))
          : []
      const items = all.slice((page - 1) * perPage, page * perPage)
      return {
        id: 'sample',
        ok: true,
        result: { ok: true, value: { items, hasNextPage: page * perPage < all.length } },
        _meta: { runtimeId: 'sample' }
      }
    }
  },
  render: () => (
    <div className="h-[640px]">
      <TaskPage />
    </div>
  )
})
