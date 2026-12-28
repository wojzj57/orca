import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import {
  collectAssemblyProblems,
  collectCliMetadataProblems,
  collectInstallerIntegrityProblems,
  parseNsisListing
} from './assemble-fork-recovery.mjs'
import { collectRunnerProblems, stageForkCliMetadata } from './run-electron-builder-fork.mjs'
import { ORCAB_RECOVERY_ASSETS, ORCAB_RECOVERY_EXE_NAME } from './orcab-installer-contract.cjs'

const require = createRequire(import.meta.url)
const { applyRecoveryNsisDefines } = require('./orcab-nsis-payload.cjs')
const { ORCAB_INSTALLER_PAYLOAD_DIR } = require('./orcab-installer-contract.cjs')

/** A clean checkout has no staged payload; this test's fork define must not require one. */
function withStagedPayload(fn) {
  const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join, dirname } = require('node:path')
  const root = mkdtempSync(join(tmpdir(), 'orcab-assembly-contract-'))
  try {
    const payload = join(root, ORCAB_INSTALLER_PAYLOAD_DIR, ORCAB_RECOVERY_EXE_NAME)
    mkdirSync(dirname(payload), { recursive: true })
    writeFileSync(payload, 'fixture')
    return fn(root, payload)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('D1/D2 fork assembly contract', () => {
  it('requires the staged NSIS payload and a real branding define', () => {
    const problems = collectAssemblyProblems({ root: 'C:\\nonexistent-for-assembly' })
    expect(problems.join(' ')).toContain('staged NSIS recovery payload')
    const fork = applyRecoveryNsisDefines([{}, {}], {
      root: 'C:\\nonexistent-for-assembly',
      forkRelease: true
    })
    expect(fork.ok).toBe(false)
  })

  it('binds branding, payload and the fork first-launch target only for fork builds', () => {
    withStagedPayload((root, payload) => {
      const defines = {}
      const commands = {}
      const official = applyRecoveryNsisDefines([{}, {}], { forkRelease: false })
      expect(official.ok).toBe(true)
      expect(official.problems).toEqual([])
      const result = applyRecoveryNsisDefines([defines, commands], { root, forkRelease: true })
      expect(result.ok).toBe(true)
      expect(defines.ORCAB_INSTALLER_BRANDING).toBe('1')
      expect(defines.ORCAB_RECOVERY_PAYLOAD).toBe(payload)
      expect(defines.ORCAB_PREFLIGHT_OPERATION).toBe('auto')
      expect(defines.ORCAB_PREFLIGHT_TARGET).toBe('auto')
    })
  })

  it('rejects a configuration that wrongly carries the Packager-only hook', () => {
    const config = { productName: 'Orcab', effectiveOptionComputed: () => false }
    expect(collectRunnerProblems({ config, env: { ORCA_FORK_RELEASE: '1' } })).toContain(
      'effectiveOptionComputed must not appear in the configuration object.'
    )
    expect(collectRunnerProblems({ config: { productName: 'Orcab' }, env: {} })).toContain(
      'ORCA_FORK_RELEASE=1 is required for the Fork NSIS build.'
    )
    expect(
      collectRunnerProblems({ config: { productName: 'Orca' }, env: { ORCA_FORK_RELEASE: '1' } })
    ).toContain('The loaded configuration is not the Windows x64 Fork Orcab shape.')
  })

  it('keeps the recovery build inputs in one source tree', () => {
    expect(
      ORCAB_RECOVERY_ASSETS.every((path) => path.startsWith('config/scripts/orcab-recovery/'))
    ).toBe(true)
    expect(ORCAB_RECOVERY_ASSETS.some((path) => path.includes('/ui/'))).toBe(false)
  })
})

describe('single-file installer integrity', () => {
  it('rejects a stub, missing embedded archive and stale output', () => {
    expect(
      collectInstallerIntegrityProblems({ installer: 'C:\\nonexistent-installer.exe' }).problems
    ).toContain('The single-file NSIS installer is missing.')
  })
})

describe('NSIS archive listing regression', () => {
  const listing = [
    'Path = $PLUGINSDIR\\app-64.7z',
    'Size = 264636777',
    'Packed Size = 264636777',
    'Path = $R9\\orcab-recovery.exe.staged',
    'Packed Size = 81452712'
  ].join('\n')

  it('accepts a single-file installer with one embedded app archive and one recovery exe', () => {
    const entries = parseNsisListing(listing)
    expect(entries.get('$PLUGINSDIR\\app-64.7z').size).toBe(264636777)
    expect([...entries.keys()].filter((key) => key.includes('orcab-recovery.exe'))).toHaveLength(1)
  })

  it('rejects an installer that lacks the embedded app archive', () => {
    const problems = collectInstallerIntegrityProblems({
      installer: 'C:\\nonexistent-installer.exe',
      listing: 'Path = $R9\\orcab-recovery.exe.staged\nPacked Size = 1'
    }).problems
    expect(problems[0]).toContain('missing')
  })

  it('rejects a duplicate recovery payload or a stub-size archive', () => {
    const duplicate = `${listing}\nPath = $R9\\orcab-recovery.exe.other\nPacked Size = 2`
    const parsed = parseNsisListing(duplicate)
    expect([...parsed.keys()].filter((key) => key.includes('orcab-recovery.exe'))).toHaveLength(2)
    const stub = listing
      .replace('Size = 264636777', 'Size = 1024')
      .replace('Packed Size = 264636777', 'Packed Size = 1024')
    const entries = parseNsisListing(stub)
    expect(entries.get('$PLUGINSDIR\\app-64.7z').size).toBeLessThan(100 * 1024 * 1024)
  })
})

it('binds the shipped CLI bytes to the ASAR header without changing a later build', () => {
  const { createHash } = require('node:crypto')
  const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
  const { join } = require('node:path')
  const key = 'out/package.json'
  const original = Buffer.from(
    `${JSON.stringify(
      {
        name: 'orca-compiled-output',
        type: 'commonjs',
        private: true,
        version: '1.4.322',
        commit: '0a1e44344984b279b8866ec2b20fac04d2b07303'
      },
      null,
      2
    )}\n`
  )
  const sum = (bytes) => createHash('sha256').update(bytes).digest('hex')
  const info = (bytes) => ({ size: bytes.length, sha256: sum(bytes), unpacked: true })
  const entries = (header) => new Map([[key, header]])
  expect(original.length).toBe(158)
  expect(sum(original)).toBe('b8e59b400012bd3e4c333bca0c7ee82ef37790387001beb6041b8998c092f42e')
  withStagedPayload((root) => {
    mkdirSync(join(root, 'out'))
    writeFileSync(join(root, key), original)
    for (const version of ['1.4.322-a1', '1.4.322-b1']) {
      const config = { files: [], asarUnpack: [key], extraMetadata: { version } }
      const staged = stageForkCliMetadata(root, config, version)
      const current = readFileSync(join(root, staged.files.at(-1).from, 'package.json'))
      expect(current.length).toBe(161)
      if (version.endsWith('-b1')) {
        expect(sum(current)).toBe(
          '4ddd7641180cd4ad3e3a29db110be79982f41056f438dc3e8807dfc22ad95988'
        )
      }
      expect(collectCliMetadataProblems(entries(info(current)), current, version)).toEqual([])
      for (const header of [
        info(original),
        { ...info(current), size: 158 },
        { ...info(current), sha256: sum(original) }
      ]) {
        expect(collectCliMetadataProblems(entries(header), current, version)).toHaveLength(1)
      }
      expect(collectCliMetadataProblems(entries(info(original)), original, version)).toHaveLength(1)
      expect(readFileSync(join(root, key))).toEqual(original)
    }
    expect(collectCliMetadataProblems(entries(info(original)), original, '1.4.322')).toEqual([])
  })
})
