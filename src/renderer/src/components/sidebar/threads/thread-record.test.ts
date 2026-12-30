
it('settles a deleted chat when its last activity follows it to another workspace', () => {
  const chat = { ...session, chat: 'c', pane: 'chat:c', provider: null }
  const deleted = { ...chat, key: '["local","w","chat","c"]', deleted: true, title: '' }
  const row = { ...chat, key: '["local","b","chat","c"]', workspace: 'b' }
  const worktree = makeWorktree({ id: row.workspace, repoId: 'repo' })
  const thread = {
    ...closedThread(row, worktree, { repos: [] }),
    paneKey: row.pane,
    saved: undefined
  }
  const project = (migrated: ReturnType<typeof migrateThreadKeys>) =>
    projectOpenThreads(
      {
        migrated,
        snapshots: [{ thread, row }],
        recent: new Map(),
        structuredTabs: [],
        settledStops: [],
        sentTabs: new Map(),
        expiryTick: null,
        stableRows: new WeakMap(),
        keepOpenThreads: true
      },
      noClosedChoices,
      new Set()
    )

  const rows = new Map([[deleted.key, deleted]])
  const first = project(migrateThreadKeys(rows, new Set()))
  expect(first.threads).toEqual([])
  expect(first.removed).toEqual([deleted.key])
  expect(first.updates.get(row.key)).toMatchObject({ workspace: 'b', deleted: true })

  const migrated = migrateThreadKeys(first.updates, new Set())
  expect(migrated.updates.size).toBe(0)
  expect(migrated.removed).toEqual([])
  const second = project(migrated)
  expect(second.threads).toEqual([])
  expect(second.updates.size).toBe(0)
  expect(second.removed).toEqual([])
})
