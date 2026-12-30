import { expect, it } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolvedWorktreeRow } from '../runtime/workspaces/catalog/resolved-worktree-row'
import { RuntimeResolvedWorktreeCache } from '../runtime/workspaces/catalog/runtime-resolved-worktree-cache'
import {
  MAIN_WINDOW_KEY,
  type WindowWorkspaceRef
} from '../../shared/window-ownership/window-claims'
import { mainWorkspaceTitle } from './main-workspace-title'

it('reads the current main selection and drops removed or transferred workspaces', () => {
  let active: WindowWorkspaceRef | null = null
  let owner = MAIN_WINDOW_KEY
  const folders = new Map([
    ['a', { name: 'Alpha' }],
    ['b', { name: 'Beta' }]
  ])
  const runtime = {
    parts: {
      window: {
        windowOwnership: {
          activeWorkspaceOf: (key: string) => (key === MAIN_WINDOW_KEY ? active : null),
          ownerOf: () => owner
        }
      },
      host: { requireStore: () => ({ getFolderWorkspace: (id: string) => folders.get(id) }) },
      sidebar: { workspaceRows: null, pairedServerRows: null },
      catalog: {}
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: supplies the selection, owner and folder reads used by this test.
  const read = () => mainWorkspaceTitle(runtime as unknown as OrcaRuntimeService)
  expect(read()).toBe('')
  active = { hostId: 'local', workspaceKey: 'folder:a' }
  expect(read()).toBe('Alpha')
  active = { hostId: 'local', workspaceKey: 'folder:b' }
  expect(read()).toBe('Beta')
  folders.set('b', { name: 'Renamed' })
  expect(read()).toBe('Renamed')
  owner = 'secondary'
  expect(read()).toBe('')
  owner = MAIN_WINDOW_KEY
  folders.delete('b')
  expect(read()).toBe('')
  active = null
  expect(read()).toBe('')
})

it('follows only the selected host across late catalog publications and invalidation', async () => {
  const workspaceKey = 'repo::Q:/dev/directory'
  const active: WindowWorkspaceRef = { hostId: 'local', workspaceKey }
  const cache = new RuntimeResolvedWorktreeCache()
  let name: string | undefined
  const runtime = {
    parts: {
      window: {
        windowOwnership: { activeWorkspaceOf: () => active, ownerOf: () => MAIN_WINDOW_KEY }
      },
      sidebar: { workspaceRows: null, pairedServerRows: null },
      catalog: { windowTitleWorktrees: cache },
      host: {
        requireStore: () => ({
          peekWorktreeMetaForHost: () =>
            name === undefined ? undefined : { displayName: name, hostId: 'local' }
        })
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: uses the real catalog cache and only the main selection and metadata reads.
  const read = () => mainWorkspaceTitle(runtime as unknown as OrcaRuntimeService)
  const titles: string[] = []
  const stop = cache.onTitleRowsChanged(() => titles.push(read()))
  const publish = async (host: 'local' | 'ssh:other', revision: number) => {
    const row = resolvedWorktreeRow(workspaceKey, host, null, undefined)
    if (!row) {
      throw new Error('Expected a resolved worktree')
    }
    row.displayName = ''
    row.branch = 'refs/heads/topic'
    await cache.getSnapshot(
      async () => ({ worktrees: [row], platformByRepoId: new Map() }),
      1000,
      revision
    )
  }
  expect(read()).toBe('')
  await publish('local', 1)
  name = ''
  expect(read()).toBe('topic')
  name = 'Pinned'
  expect(read()).toBe('Pinned')
  name = undefined
  cache.invalidateResolved()
  await publish('ssh:other', 2)
  await publish('local', 3)
  stop()
  await publish('ssh:other', 4)
  expect(titles).toEqual(['topic', '', '', 'topic'])
})
