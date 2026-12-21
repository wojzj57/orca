import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import {
  collectWindowsLinkerProblems,
  firstLinkerInPath,
  resolveMsvcLinker,
  windowsLinkerPathEntry
} from './windows-linker-preflight.mjs'

const TOOLS = 'C:\\VC\\Tools\\MSVC\\14.44.35207\\'
const LINKER_DIR = join(TOOLS, 'bin', 'HostX64', 'x64')
const LINKER = join(LINKER_DIR, 'link.exe')
const GIT_BIN = 'C:\\Program Files\\Git\\usr\\bin'
const GIT_LINKER = join(GIT_BIN, 'link.exe')

function harness({ entries = new Set([LINKER, GIT_LINKER]), banner = true } = {}) {
  const env = {
    VCToolsInstallDir: TOOLS,
    PATH: `${GIT_BIN};${LINKER_DIR};C:\\Windows\\System32`
  }
  const exists = (file) => entries.has(file)
  const spawn = () => ({
    stdout: banner ? 'Microsoft (R) Incremental Linker Version 14.44.35226.0\r\n' : '',
    stderr: ''
  })
  return { env, exists, spawn }
}

describe('fresh Git Bash MSVC linker selection', () => {
  it('rejects a PATH that resolves link.exe to the Git coreutils link (old runner behavior)', () => {
    const { env, exists, spawn } = harness()
    expect(firstLinkerInPath({ env, exists })).toBe(GIT_LINKER)
    const { problems, pathLinker } = collectWindowsLinkerProblems({ env, exists, spawn })
    expect(pathLinker).toBe(GIT_LINKER)
    expect(problems.join('\n')).toMatch(/PATH resolves link.exe to .*Git.*usr.*bin.*link.exe/)
  })
  it('accepts the fixed PATH whose first link.exe is the verified MSVC x64 linker', () => {
    const { env, exists, spawn } = harness()
    const fixed = { ...env, PATH: `${LINKER_DIR};${env.PATH}` }
    expect(firstLinkerInPath({ env: fixed, exists })).toBe(LINKER)
    expect(collectWindowsLinkerProblems({ env: fixed, exists, spawn }).problems).toEqual([])
    expect(windowsLinkerPathEntry({ env: fixed, exists })).toBe(LINKER_DIR)
  })
  it('rejects a link.exe that is not the MSVC incremental linker', () => {
    const { env, exists } = harness({ banner: false })
    const fixed = { ...env, PATH: `${LINKER_DIR};${env.PATH}` }
    expect(
      collectWindowsLinkerProblems({
        env: fixed,
        exists,
        spawn: () => ({ stdout: '', stderr: '' })
      }).problems.join('\n')
    ).toMatch(/is not the MSVC incremental linker/)
  })
  it('fails early when the prepared MSVC environment is missing or incomplete', () => {
    expect(resolveMsvcLinker({ env: {}, exists: () => false }).problems[0]).toMatch(
      /VCToolsInstallDir is missing/
    )
    expect(resolveMsvcLinker({ env: harness().env, exists: () => false }).problems[0]).toMatch(
      /unavailable/
    )
  })
})
