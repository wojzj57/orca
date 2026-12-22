import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FORK_IDENTITY_FILE_NAME,
  isPackagedForkReleaseClient,
  readForkBuildIdentity
} from './fork-build-identity'
import { ForkUpdateManager } from './fork-update-manager'
import { getForkReleaseConfig } from './fork-release-config'
import type { ForkReleaseCandidate, ForkUpdateSource } from './fork-update-source'
import { getForkReleaseUrl } from '../../../shared/updater/fork-release-update-policy'

const { app, shell } = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '1.4.313-b9' },
  shell: { openExternal: vi.fn(async () => undefined) }
}))
vi.mock('electron', () => ({ app, shell }))

const VALID_IDENTITY = '{"schemaVersion":1,"product":"com.wojzj57.orca"}\n'

let resources: string

beforeEach(async () => {
  resources = await mkdtemp(join(tmpdir(), 'orca-fork-identity-'))
})

afterEach(async () => {
  await rm(resources, { recursive: true, force: true })
})

function identityReader() {
  return (path: string) => readForkBuildIdentity(path)
}

async function packaged(version: string, overrides: Record<string, unknown> = {}) {
  return isPackagedForkReleaseClient({
    version,
    isPackaged: true,
    platform: 'win32',
    arch: 'x64',
    resourcesPath: resources,
    readIdentity: identityReader(),
    ...overrides
  })
}

describe('packaged Fork build identity', () => {
  it('recognizes a b client from the packaged identity file with no build environment variable', async () => {
    expect('ORCA_FORK_RELEASE' in process.env).toBe(false)
    await writeFile(join(resources, FORK_IDENTITY_FILE_NAME), VALID_IDENTITY, 'utf8')
    expect(await packaged('1.4.313-b9')).toBe(true)
    expect(await packaged('1.4.313-b10')).toBe(true)
  })

  it('rejects missing, damaged, wrong-field and conflicting markers', async () => {
    expect(await packaged('1.4.313-b9')).toBe(false)
    const cases: [string, string][] = [
      ['not json', 'damaged'],
      ['{}', 'conflict'],
      ['{"schemaVersion":2,"product":"com.wojzj57.orca"}', 'conflict'],
      ['{"schemaVersion":1,"product":"com.stablyai.orca"}', 'conflict'],
      ['{"schemaVersion":1,"product":"com.wojzj57.orca","url":"https://evil.test"}', 'conflict'],
      ['{"schemaVersion":1,"product":"com.wojzj57.orca","trusted":true}', 'conflict']
    ]
    for (const [text, reason] of cases) {
      await writeFile(join(resources, FORK_IDENTITY_FILE_NAME), text, 'utf8')
      expect(await readForkBuildIdentity(resources)).toEqual({ ok: false, reason })
      expect(await packaged('1.4.313-b9')).toBe(false)
    }
  })

  it('rejects official builds, a-series, non-win32/x64 and unpackaged clients', async () => {
    await writeFile(join(resources, FORK_IDENTITY_FILE_NAME), VALID_IDENTITY, 'utf8')
    expect(await packaged('1.4.313')).toBe(false)
    expect(await packaged('1.4.313-rc.1')).toBe(false)
    expect(await packaged('1.4.313-a9')).toBe(false)
    expect(await packaged('1.4.313-b9', { platform: 'darwin' })).toBe(false)
    expect(await packaged('1.4.313-b9', { arch: 'arm64' })).toBe(false)
    expect(await packaged('1.4.313-b9', { isPackaged: false })).toBe(false)
    expect(app.isPackaged).toBe(true)
  })

  it('uses the real identity file through the updater initialization path, not an injected true', async () => {
    const candidate: ForkReleaseCandidate = {
      tag: 'v1.4.313-b10',
      version: '1.4.313-b10',
      published: true,
      prerelease: false,
      draft: false,
      htmlUrl: getForkReleaseUrl('v1.4.313-b10'),
      assets: []
    }
    const source: ForkUpdateSource = {
      listReleases: async () => ({ candidates: [candidate] }),
      fetchReleaseArtifacts: async () => null
    }
    const manager = new ForkUpdateManager({
      config: getForkReleaseConfig(),
      source,
      getVersion: () => app.getVersion(),
      isForkBuild: () =>
        isPackagedForkReleaseClient({
          version: app.getVersion(),
          isPackaged: app.isPackaged,
          platform: process.platform,
          arch: 'x64',
          resourcesPath: resources,
          readIdentity: identityReader()
        })
    })
    expect(await manager.resolveApplicability()).toBe(false)
    await writeFile(join(resources, FORK_IDENTITY_FILE_NAME), VALID_IDENTITY, 'utf8')
    expect(await manager.resolveApplicability()).toBe(true)
    manager.check(true)
    await vi.waitFor(() => undefined, { interval: 0 })
    for (let index = 0; index < 16; index += 1) {
      await Promise.resolve()
    }
    expect(manager.getStatus()).toMatchObject({
      state: 'error',
      messageCode: 'forkUnsignedOfficialRelease',
      forkReleaseUrl: getForkReleaseUrl('v1.4.313-b10')
    })
    await rm(join(resources, FORK_IDENTITY_FILE_NAME), { force: true })
    expect(await manager.resolveApplicability()).toBe(false)
  })
})
