import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FORK_BRAND_ARGUMENT,
  ORCAB_APP_NAME,
  ORCA_APP_NAME,
  isValidForkIdentity,
  readForkBrandArgument,
  readForkBrandFromIdentity,
  readForkBrandFromResources,
  resolveDisplayAppName
} from './fork-brand'

const IDENTITY = '{\n  "schemaVersion": 1,\n  "product": "com.wojzj57.orca"\n}\n'

function resources(bytes?: string | Buffer): Parameters<typeof readForkBrandFromResources>[0] {
  return {
    platform: 'win32',
    isPackaged: true,
    resourcesPath: 'C:/Program Files/Orca/resources',
    readFileSync: (path: string) => {
      expect(path).toBe(join('C:/Program Files/Orca/resources', 'orca-fork-identity.json'))
      if (bytes === undefined) {
        throw new Error('ENOENT')
      }
      return bytes
    },
    join
  }
}

describe('fork display brand', () => {
  it('is derived only from the exact packaged identity object', () => {
    expect(readForkBrandFromIdentity(IDENTITY)).toBe(ORCAB_APP_NAME)
    expect(readForkBrandFromIdentity(Buffer.from(IDENTITY))).toBe(ORCAB_APP_NAME)
    expect(isValidForkIdentity({ schemaVersion: 1, product: 'com.wojzj57.orca' })).toBe(true)
    for (const value of [
      'not json',
      'null',
      '[]',
      '{}',
      '{"schemaVersion":1}',
      '{"schemaVersion":2,"product":"com.wojzj57.orca"}',
      '{"schemaVersion":1,"product":"com.stablyai.orca"}',
      '{"schemaVersion":1,"product":"com.wojzj57.orca","version":"1.4.319-b1"}',
      '{"schemaVersion":"1","product":"com.wojzj57.orca"}'
    ]) {
      expect(isValidForkIdentity(value === 'not json' ? null : JSON.parse(value))).toBe(false)
      expect(readForkBrandFromIdentity(value)).toBeNull()
    }
  })

  it('gates the brand on win32, packaged, and the resources identity file', () => {
    expect(readForkBrandFromResources(resources(IDENTITY))).toBe(ORCAB_APP_NAME)
    expect(readForkBrandFromResources({ ...resources(IDENTITY), platform: 'darwin' })).toBeNull()
    expect(readForkBrandFromResources({ ...resources(IDENTITY), platform: 'linux' })).toBeNull()
    expect(readForkBrandFromResources({ ...resources(IDENTITY), isPackaged: false })).toBeNull()
    expect(readForkBrandFromResources({ ...resources(IDENTITY), resourcesPath: null })).toBeNull()
    expect(readForkBrandFromResources(resources())).toBeNull()
    expect(
      readForkBrandFromResources(resources('{"schemaVersion":1,"product":"other"}'))
    ).toBeNull()
  })

  it('carries the same brand to renderer preloads and keeps every other build official', () => {
    expect(readForkBrandArgument([FORK_BRAND_ARGUMENT])).toBe(ORCAB_APP_NAME)
    expect(resolveDisplayAppName(readForkBrandArgument([FORK_BRAND_ARGUMENT]))).toBe(ORCAB_APP_NAME)
    expect(readForkBrandArgument([])).toBeNull()
    expect(readForkBrandArgument(['--orca-window-key=main'])).toBeNull()
    expect(resolveDisplayAppName(null)).toBe(ORCA_APP_NAME)
  })
})
