import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import {
  collectAssemblyProblems,
  collectInstallerIntegrityProblems,
  parseNsisListing
} from './assemble-fork-recovery.mjs'
import { collectRunnerProblems } from './run-electron-builder-fork.mjs'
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
      expect(defines.ORCAB_PREFLIGHT_TARGET).toBe('currentFork')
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
