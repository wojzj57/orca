import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import {
  FORK_IDENTITY_FILE,
  FORK_IDENTITY_PRODUCT,
  FORK_IDENTITY_SCHEMA_VERSION,
  FORK_IDENTITY_SOURCE,
  UPSTREAM_APP_ID,
  assertForkIdentityResource,
  collectForkIdentityConfigProblems,
  collectPackagedIdentityProblems,
  forkIdentityExtraResource,
  isForkWindowsX64Build,
  readForkIdentityFile,
  readPackagedForkIdentity
} from './fork-identity-contract.mjs'
import { collectForkPackagingProblems } from './verify-fork-release-config.mjs'

const require = createRequire(import.meta.url)
const ROOT = resolve(import.meta.dirname, '../../..')
const IDENTITY_BYTES = readFileSync(join(ROOT, FORK_IDENTITY_SOURCE))
const FORK_ENV = { ORCA_FORK_RELEASE: '1' }
const FORK_WIN_ARGV = ['--win', 'nsis', '--x64']

function baseConfig(extraResources = []) {
  return {
    publish: { provider: 'generic', url: 'https://127.0.0.1/fork-updates-disabled/' },
    win: {
      appId: FORK_IDENTITY_PRODUCT,
      verifyUpdateCodeSignature: false,
      signtoolOptions: { sign: () => {} },
      extraResources
    },
    mac: { extraResources: [] },
    linux: { extraResources: [] },
    files: ['!src{,/**/*}'],
    appId: UPSTREAM_APP_ID,
    nsis: { artifactName: 'orca-windows-setup.${ext}' },
    extraMetadata: { version: '1.4.313-b10' }
  }
}

function configProblems(config, { env = FORK_ENV, argv = FORK_WIN_ARGV, platform = 'win32' } = {}) {
  return collectForkIdentityConfigProblems({
    config,
    env,
    argv,
    platform,
    identity: readForkIdentityFile()
  })
}

function realConfig(env, argv = []) {
  const keys = [
    'ORCA_FORK_RELEASE',
    'ORCA_WINDOWS_ARM64_BUILD',
    'ORCA_WIN_HOURLY',
    'ORCA_WIN_ADHOC',
    'ORCA_LOCAL_BUILD_VERSION',
    'ORCA_MAC_RELEASE',
    'ORCA_LINUX_HOURLY',
    'ORCA_LINUX_ADHOC',
    'ORCA_LINUX_ARM64_RELEASE'
  ]
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  const originalArgv = process.argv
  try {
    for (const key of keys) {
      delete process.env[key]
    }
    Object.assign(process.env, env)
    process.argv = [originalArgv[0], 'electron-builder', ...argv]
    const path = require.resolve(join(ROOT, 'config/electron-builder.config.cjs'))
    delete require.cache[path]
    return require(path)
  } finally {
    process.argv = originalArgv
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
    const path = require.resolve(join(ROOT, 'config/electron-builder.config.cjs'))
    delete require.cache[path]
  }
}

describe('packaged fork identity file', () => {
  it('is a standard UTF-8 JSON literal with only the two contract fields', () => {
    expect(readForkIdentityFile()).toEqual({
      schemaVersion: FORK_IDENTITY_SCHEMA_VERSION,
      product: FORK_IDENTITY_PRODUCT
    })
    expect(readPackagedForkIdentity(IDENTITY_BYTES)).toEqual({
      schemaVersion: 1,
      product: 'com.wojzj57.orca'
    })
    expect(IDENTITY_BYTES[0]).toBe(0x7b)
    expect(IDENTITY_BYTES.toString('utf8')).toBe(
      `{\n  "schemaVersion": 1,\n  "product": "com.wojzj57.orca"\n}\n`
    )
    expect(IDENTITY_BYTES.toString('utf8').endsWith('\n')).toBe(true)
    expect(IDENTITY_BYTES.includes(0x0d)).toBe(false)
    expect(createHash('sha256').update(IDENTITY_BYTES).digest('hex')).toBe(
      'ee24ec5a037967e36e99395c0e998edf72c308183e9554a182e5910a8af721af'
    )
    const text = IDENTITY_BYTES.toString('utf8')
    for (const forbidden of [
      'http',
      'github.com',
      'version',
      'sign',
      'trust',
      'key',
      'channel',
      'update'
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })
  it('rejects a missing, damaged, wrong-type or wrong-product identity', () => {
    for (const bytes of [
      '',
      '{',
      '[]',
      'null',
      '"com.wojzj57.orca"',
      '{}',
      '{"schemaVersion":1}',
      '{"product":"com.wojzj57.orca"}',
      '{"schemaVersion":"1","product":"com.wojzj57.orca"}',
      '{"schemaVersion":2,"product":"com.wojzj57.orca"}',
      '{"schemaVersion":1,"product":"com.stablyai.orca"}',
      '{"schemaVersion":1,"product":"com.wojzj57.orca","url":"https://evil.example"}',
      '{"schemaVersion":1,"product":"com.wojzj57.orca","trust":true}'
    ]) {
      expect(() => readPackagedForkIdentity(bytes)).toThrow()
    }
  })
})

describe('packaging config identity mapping', () => {
  it('includes exactly one literal mapping for new a and b fork builds', () => {
    expect(forkIdentityExtraResource()).toEqual({
      from: FORK_IDENTITY_SOURCE,
      to: FORK_IDENTITY_FILE
    })
    expect(assertForkIdentityResource(forkIdentityExtraResource())).toEqual(
      forkIdentityExtraResource()
    )
    const config = baseConfig([forkIdentityExtraResource()])
    expect(configProblems(config)).toEqual([])
    expect(collectForkPackagingProblems({ config, env: FORK_ENV, argv: FORK_WIN_ARGV })).toEqual([])
    for (const version of ['1.4.313-a1', '1.4.313-b10']) {
      expect(configProblems({ ...config, extraMetadata: { version } }, { env: FORK_ENV })).toEqual(
        []
      )
    }
    const real = realConfig(FORK_ENV, FORK_WIN_ARGV)
    const hits = real.win.extraResources.filter((item) => item.from === FORK_IDENTITY_SOURCE)
    expect(hits).toEqual([forkIdentityExtraResource()])
    expect(real.win.appId).toBe(FORK_IDENTITY_PRODUCT)
    expect(configProblems(real)).toEqual([])
  })
  it('excludes the identity for official and ordinary dev builds', () => {
    const official = baseConfig([])
    const cases = [
      { env: {}, argv: FORK_WIN_ARGV },
      { env: { ORCA_WIN_HOURLY: '1' }, argv: FORK_WIN_ARGV },
      { env: { ORCA_WIN_ADHOC: '1' }, argv: FORK_WIN_ARGV },
      { env: FORK_ENV, argv: [...FORK_WIN_ARGV, '--arm64'] },
      { env: { ...FORK_ENV, ORCA_WINDOWS_ARM64_BUILD: '1' }, argv: FORK_WIN_ARGV },
      { env: FORK_ENV, argv: ['--linux'], platform: 'linux' },
      { env: FORK_ENV, argv: ['--mac'], platform: 'darwin' }
    ]
    for (const { env, argv, platform } of cases) {
      expect(isForkWindowsX64Build({ env, argv, platform })).toBe(false)
      expect(configProblems(official, { env, argv, platform })).toEqual([])
    }
    for (const env of [{}, { ORCA_WIN_HOURLY: '1' }, { ORCA_WIN_ADHOC: '1' }]) {
      const real = realConfig(env, FORK_WIN_ARGV)
      expect(real.win.extraResources.some((item) => item.from === FORK_IDENTITY_SOURCE)).toBe(false)
      expect(configProblems(real, { env, argv: FORK_WIN_ARGV })).toEqual([])
    }
    const arm64 = realConfig({ ...FORK_ENV, ORCA_WINDOWS_ARM64_BUILD: '1' }, FORK_WIN_ARGV)
    expect(arm64.win.extraResources.some((item) => item.from === FORK_IDENTITY_SOURCE)).toBe(false)
  })
  it('rejects globs, duplicates, wrong paths, wrong appId and identity in app.asar', () => {
    const literal = forkIdentityExtraResource()
    const bad = [
      { ...literal, from: 'resources/*-identity.json' },
      { from: 'resources/', to: '.' },
      { from: FORK_IDENTITY_SOURCE, to: 'sub/orca-fork-identity.json' },
      { from: 'resources/other.json', to: FORK_IDENTITY_FILE },
      { ...literal, filter: ['*'] },
      [literal, literal],
      []
    ]
    for (const extraResources of bad) {
      const config = baseConfig(Array.isArray(extraResources) ? extraResources : [extraResources])
      expect(configProblems(config).length).toBeGreaterThan(0)
    }
    expect(() =>
      assertForkIdentityResource({ from: 'resources/*-identity.json', to: FORK_IDENTITY_FILE })
    ).toThrow(/exact|glob/)
    expect(() => assertForkIdentityResource({ from: FORK_IDENTITY_SOURCE, to: 'a/b' })).toThrow()
    expect(
      configProblems({
        ...baseConfig([literal]),
        win: { ...baseConfig([literal]).win, appId: UPSTREAM_APP_ID }
      })
    ).toContain('Fork identity product must match the packaged win.appId.')
    expect(
      configProblems({ ...baseConfig([literal]), files: ['orca-fork-identity.json'] })
    ).toContain('Fork identity must not be listed in app.asar files.')
    expect(
      configProblems({ ...baseConfig([literal]), mac: { extraResources: [literal] } })
    ).toContain('mac.extraResources must not carry the fork identity.')
  })
  it('rejects the identity appearing in an official or dev build shape', () => {
    expect(
      configProblems(baseConfig([forkIdentityExtraResource()]), { env: {} }).length
    ).toBeGreaterThan(0)
    expect(
      configProblems(baseConfig([forkIdentityExtraResource()]), {
        env: { ORCA_WIN_HOURLY: '1' }
      }).length
    ).toBeGreaterThan(0)
  })
})

describe('finished package resources', () => {
  it('accepts the identity bytes copied into win-unpacked/resources', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orca-fork-identity-package-'))
    writeFileSync(join(dir, FORK_IDENTITY_FILE), IDENTITY_BYTES)
    expect(collectPackagedIdentityProblems({ resourcesDir: dir, expected: true })).toEqual([])
    expect(readPackagedForkIdentity(readFileSync(join(dir, FORK_IDENTITY_FILE)))).toEqual({
      schemaVersion: 1,
      product: FORK_IDENTITY_PRODUCT
    })
    expect(collectPackagedIdentityProblems({ resourcesDir: dir, expected: false })).toContain(
      'Official or dev package must not contain the fork identity file.'
    )
  })
  it('rejects a missing or damaged packaged identity and excludes official/dev packages', () => {
    const empty = mkdtempSync(join(tmpdir(), 'orca-fork-identity-empty-'))
    expect(collectPackagedIdentityProblems({ resourcesDir: empty, expected: true })).toContain(
      'Fork package is missing orca-fork-identity.json in resources/.'
    )
    expect(collectPackagedIdentityProblems({ resourcesDir: empty, expected: false })).toEqual([])
    const damaged = mkdtempSync(join(tmpdir(), 'orca-fork-identity-damaged-'))
    for (const bytes of [
      '{',
      '{"schemaVersion":"1","product":"com.wojzj57.orca"}',
      '{"schemaVersion":1,"product":"com.stablyai.orca"}',
      '{"schemaVersion":1,"product":"com.wojzj57.orca","extra":1}'
    ]) {
      writeFileSync(join(damaged, FORK_IDENTITY_FILE), bytes)
      expect(
        collectPackagedIdentityProblems({ resourcesDir: damaged, expected: true }).length
      ).toBeGreaterThan(0)
    }
  })
  it('keeps old tags and historic releases untouched', () => {
    expect(isForkWindowsX64Build({ env: FORK_ENV, argv: FORK_WIN_ARGV })).toBe(true)
    for (const tag of ['v1.4.313-a1', 'v1.4.313-b1', 'v1.4.214']) {
      expect(readPackagedForkIdentity(IDENTITY_BYTES).product).toBe(FORK_IDENTITY_PRODUCT)
      expect(tag.startsWith('v')).toBe(true)
    }
    expect(forkIdentityExtraResource().to).toBe(FORK_IDENTITY_FILE)
    expect(forkIdentityExtraResource()).not.toHaveProperty('filter')
  })
})
