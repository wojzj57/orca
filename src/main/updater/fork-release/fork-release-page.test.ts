import { afterEach, describe, expect, it, vi } from 'vitest'
import { ForkUpdateManager } from './fork-update-manager'
import { getForkReleaseConfig } from './fork-release-config'
import { getForkReleaseUrl } from '../../../shared/updater/fork-release-update-policy'
import type { ForkReleaseCandidate, ForkUpdateSource } from './fork-update-source'

const { app, shell } = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '1.4.313-b9' },
  shell: { openExternal: vi.fn(async () => undefined) }
}))
vi.mock('electron', () => ({ app, shell }))

const CORRECT_URL = getForkReleaseUrl('v1.4.313-b10')

function sourceFor(candidates: ForkReleaseCandidate[]): ForkUpdateSource {
  return {
    listReleases: async () => ({ candidates }),
    fetchReleaseArtifacts: async () => null
  }
}

function candidate(overrides: Partial<ForkReleaseCandidate> = {}): ForkReleaseCandidate {
  return {
    tag: 'v1.4.313-b10',
    version: '1.4.313-b10',
    published: true,
    prerelease: false,
    draft: false,
    htmlUrl: CORRECT_URL,
    assets: [],
    ...overrides
  }
}

async function unsignedManager(
  candidates: ForkReleaseCandidate[],
  source: ForkUpdateSource = sourceFor(candidates)
): Promise<ForkUpdateManager> {
  const manager = new ForkUpdateManager({
    config: getForkReleaseConfig(),
    source,
    getVersion: () => app.getVersion(),
    isForkBuild: () => true
  })
  manager.check(true)
  await vi.waitFor(() => undefined, { interval: 0 })
  for (let index = 0; index < 16; index += 1) {
    await Promise.resolve()
  }
  return manager
}

describe('controlled Fork release page entry', () => {
  afterEach(() => {
    shell.openExternal.mockClear()
  })

  it('opens only the exact b10 page after re-checking the live candidate', async () => {
    const manager = await unsignedManager([candidate()])
    expect(manager.getStatus()).toMatchObject({
      state: 'error',
      messageCode: 'forkUnsignedOfficialRelease',
      forkReleaseUrl: CORRECT_URL
    })
    manager.openManualReleasePage()
    expect(shell.openExternal).toHaveBeenCalledWith(CORRECT_URL)
  })

  it('refuses an upstream, external, a-series, wrong-version or stale candidate', async () => {
    const cases = [
      candidate({ htmlUrl: 'https://github.com/stablyai/orca/releases/tag/v1.4.313-b10' }),
      candidate({ version: '1.4.313-a9', tag: 'v1.4.313-a9' }),
      candidate({ version: '1.4.313-b9', tag: 'v1.4.313-b9' }),
      candidate({ version: '1.4.312-b1', tag: 'v1.4.312-b1' })
    ]
    for (const bad of cases) {
      const manager = await unsignedManager([bad])
      manager.openManualReleasePage()
      expect(shell.openExternal, bad.tag).not.toHaveBeenCalled()
    }
  })

  it('refuses to open after the unsigned notice is replaced by another status', async () => {
    await unsignedManager([candidate()])
    shell.openExternal.mockClear()
    let live: ForkReleaseCandidate[] = [candidate()]
    const mutable: ForkUpdateSource = {
      listReleases: async () => ({ candidates: live }),
      fetchReleaseArtifacts: async () => null
    }
    const current = await unsignedManager(live, mutable)
    live = []
    current.check(true)
    await vi.waitFor(() => undefined, { interval: 0 })
    for (let index = 0; index < 16; index += 1) {
      await Promise.resolve()
    }
    expect(current.getStatus().state).toBe('not-available')
    current.openManualReleasePage()
    expect(shell.openExternal).not.toHaveBeenCalled()
  })
})
