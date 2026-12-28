import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const FORK_IDENTITY = '{\n  "schemaVersion": 1,\n  "product": "com.wojzj57.orca"\n}\n'
const platform = process.platform
const arch = process.arch
let resourcesPath: string

async function load() {
  vi.resetModules()
  const brand = await import('./fork-brand')
  await brand.initializeForkBrand(process.env.ORCA_PACKAGED_APP === '1')
  return brand
}

function writeIdentity(bytes: string): void {
  writeFileSync(join(resourcesPath, 'orca-fork-identity.json'), bytes)
}

beforeEach(() => {
  resourcesPath = mkdtempSync(join(tmpdir(), 'orcab-brand-'))
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  Object.defineProperty(process, 'arch', { value: 'x64', configurable: true })
  Object.assign(process, { resourcesPath })
  process.env.ORCA_PACKAGED_APP = '1'
})

afterEach(() => {
  rmSync(resourcesPath, { recursive: true, force: true })
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  Object.defineProperty(process, 'arch', { value: arch, configurable: true })
  Reflect.deleteProperty(process, 'resourcesPath')
  delete process.env.ORCA_PACKAGED_APP
})

describe('packaged fork display name', () => {
  it('shows Orcab only for the trusted Windows x64 fork identity and keeps the official name otherwise', async () => {
    writeIdentity(FORK_IDENTITY)
    const fork = await load()
    expect(fork.getDisplayAppName()).toBe('Orcab')
    expect(fork.formatDisplayAppNameArgument()).toBe('--orca-fork-brand')

    for (const bytes of [
      '{"schemaVersion":1,"product":"com.stablyai.orca"}',
      '{"schemaVersion":2,"product":"com.wojzj57.orca"}',
      '{"schemaVersion":1,"product":"com.wojzj57.orca","version":"1.4.319-b1"}',
      'not json'
    ]) {
      writeIdentity(bytes)
      const official = await load()
      expect(official.getDisplayAppName()).toBe('Orca')
      expect(official.formatDisplayAppNameArgument()).toBeNull()
    }

    rmSync(join(resourcesPath, 'orca-fork-identity.json'))
    const missing = await load()
    expect(missing.getDisplayAppName()).toBe('Orca')

    writeIdentity(FORK_IDENTITY)
    process.env.ORCA_PACKAGED_APP = '0'
    const dev = await load()
    expect(dev.getDisplayAppName()).toBe('Orca')
    expect(dev.formatDisplayAppNameArgument()).toBeNull()

    process.env.ORCA_PACKAGED_APP = '1'
    Object.defineProperty(process, 'arch', { value: 'arm64', configurable: true })
    expect((await load()).formatDisplayAppNameArgument()).toBeNull()
    Object.defineProperty(process, 'arch', { value: 'x64', configurable: true })
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    expect((await load()).formatDisplayAppNameArgument()).toBeNull()
  })
})
