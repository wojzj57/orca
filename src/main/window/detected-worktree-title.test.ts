import { expect, it } from 'vitest'
import { RuntimeResolvedWorktreeCache } from '../runtime/workspaces/catalog/runtime-resolved-worktree-cache'
import { resolvedWorktreeRow } from '../runtime/workspaces/catalog/resolved-worktree-row'
import {
  bumpLocalWorktreeScanGeneration,
  getLocalWorktreeCatalogVersion
} from '../workspaces/catalog/local-worktree-scan-generation'
import {
  beginDetectedTitleListing,
  detectedTitleRow,
  watchMainTitleRows
} from './detected-worktree-title'

it('keeps early discovery for the first selection but drops overtaken and previous visits', () => {
  const runtime = {
    parts: { catalog: { windowTitleWorktrees: new RuntimeResolvedWorktreeCache() } }
  }
  const stop = watchMainTitleRows(runtime, () => {})
  const id = 'repo::Q:/dev/checkout'
  const row = resolvedWorktreeRow(id, 'local', null, undefined)
  if (!row) {
    throw new Error('Expected a resolved worktree')
  }
  const start = () => {
    const accept = beginDetectedTitleListing(runtime, 'repo')
    return (branch: string) =>
      accept?.({
        repoId: 'repo',
        authoritative: true,
        source: 'git',
        catalogVersion: getLocalWorktreeCatalogVersion('repo'),
        worktrees: [
          { ...row, branch, ownership: 'orca-managed', visible: true, selectedCheckout: false }
        ]
      })
  }
  const old = start()
  start()('refs/heads/topic')
  old('refs/heads/stale')
  expect(detectedTitleRow(runtime, id)?.branch).toBe('refs/heads/topic')
  const pending = start()
  detectedTitleRow(runtime, 'repo::Q:/dev/other')
  detectedTitleRow(runtime, id)
  pending('refs/heads/previous')
  expect(detectedTitleRow(runtime, id)).toBe(undefined)
  const late = start()
  stop()
  late('refs/heads/closed')
  expect(detectedTitleRow(runtime, id)).toBe(undefined)
})

it('reuses sibling rows and accepts a retried listing after the prior generation expires', () => {
  const runtime = {
    parts: { catalog: { windowTitleWorktrees: new RuntimeResolvedWorktreeCache() } }
  }
  const stop = watchMainTitleRows(runtime, () => {})
  const repoId = 'title-switch'
  const makeRow = (name: string) => {
    const row = resolvedWorktreeRow(`${repoId}::Q:/dev/${name}`, 'local', null, undefined)
    if (!row) {
      throw new Error('Expected a resolved worktree')
    }
    return { ...row, ownership: 'orca-managed' as const, visible: true, selectedCheckout: false }
  }
  const a = makeRow('a')
  const b = makeRow('b')
  const listing = {
    repoId,
    authoritative: true,
    source: 'git' as const,
    catalogVersion: getLocalWorktreeCatalogVersion(repoId),
    worktrees: [a, b]
  }
  detectedTitleRow(runtime, a.id)
  beginDetectedTitleListing(runtime, repoId)?.(listing)
  expect(detectedTitleRow(runtime, b.id)?.displayName).toBe('b')
  expect(detectedTitleRow(runtime, a.id)?.displayName).toBe('a')
  const retry = beginDetectedTitleListing(runtime, repoId)
  bumpLocalWorktreeScanGeneration(repoId)
  expect(detectedTitleRow(runtime, a.id)).toBe(undefined)
  retry?.({
    ...listing,
    catalogVersion: getLocalWorktreeCatalogVersion(repoId),
    worktrees: [{ ...a, displayName: 'updated' }]
  })
  expect(detectedTitleRow(runtime, a.id)?.displayName).toBe('updated')
  expect(detectedTitleRow(runtime, b.id)).toBeNull()
  stop()
})

it('drops a recorded removal after switching to its row without replacing a healthy sibling', () => {
  const runtime = {
    parts: { catalog: { windowTitleWorktrees: new RuntimeResolvedWorktreeCache() } }
  }
  const repoId = 'title-removal'
  const a = resolvedWorktreeRow('title-removal::Q:/dev/a', 'local', null, undefined)
  const b = resolvedWorktreeRow('title-removal::Q:/dev/b', 'local', null, undefined)
  if (!a || !b) {
    throw new Error('Expected both worktrees')
  }
  const rows = [a, b].map((row) => ({
    ...row,
    ownership: 'orca-managed' as const,
    visible: true,
    selectedCheckout: false
  }))
  const listing = {
    repoId,
    authoritative: true,
    source: 'git' as const,
    catalogVersion: getLocalWorktreeCatalogVersion(repoId),
    worktrees: rows
  }
  let selected = a.id
  const read = () => detectedTitleRow(runtime, selected)?.displayName
  let title: string | undefined
  const stop = watchMainTitleRows(runtime, () => {
    title = read()
  })
  beginDetectedTitleListing(runtime, repoId)?.(listing)
  const complete = beginDetectedTitleListing(runtime, repoId)
  selected = b.id
  title = read()
  expect(title).toBe('b')
  complete?.({
    ...listing,
    worktrees: rows.map((row) =>
      row.id === b.id ? { ...row, removing: true, removalRecorded: true } : row
    )
  })
  expect(title).toBe(undefined)
  expect(detectedTitleRow(runtime, b.id)).toBeNull()
  expect(detectedTitleRow(runtime, a.id)?.displayName).toBe('a')
  stop()
})
