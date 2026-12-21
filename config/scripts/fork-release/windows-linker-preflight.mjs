#!/usr/bin/env node
// Restore the x64 MSVC linker in a freshly started Git Bash, whose MSYS init prepends /usr/bin.
// Usage: node windows-linker-preflight.mjs >> "$GITHUB_PATH" (or --json for local inspection).

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { pathToFileURL } from 'node:url'

const MSVC_LINKER_BANNER = /Microsoft \(R\) Incremental Linker/i

function envValue(env, name) {
  return Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
}

export function resolveMsvcLinker({ env = process.env, exists = existsSync } = {}) {
  const tools = envValue(env, 'VCToolsInstallDir')
  if (!tools) {
    return { problems: ['VCToolsInstallDir is missing; the MSVC environment was not prepared.'] }
  }
  const directory = win32.join(tools, 'bin', 'HostX64', 'x64')
  const linker = win32.join(directory, 'link.exe')
  if (!exists(linker)) {
    return { problems: [`MSVC x64 linker ${linker} is unavailable.`], directory, linker }
  }
  return { problems: [], directory, linker }
}

function probeLinker(program, exists = existsSync, spawn = spawnSync) {
  if (!exists(program)) {
    return { ok: false, detail: `${program} does not exist` }
  }
  const result = spawn(program, ['/?'], {
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000
  })
  const banner = `${result.stdout ?? ''}${result.stderr ?? ''}`
  return MSVC_LINKER_BANNER.test(banner)
    ? { ok: true }
    : { ok: false, detail: `${program} is not the MSVC incremental linker` }
}

/** The PATH entry rustc/cargo resolve `link.exe` from, as a Windows process sees it. */
export function firstLinkerInPath({ env = process.env, exists = existsSync } = {}) {
  for (const entry of (envValue(env, 'PATH') ?? '').split(';').filter(Boolean)) {
    const candidate = win32.join(entry, 'link.exe')
    if (exists(candidate)) {
      return candidate
    }
  }
  return null
}

export function collectWindowsLinkerProblems({
  env = process.env,
  exists = existsSync,
  spawn = spawnSync,
  platform = process.platform
} = {}) {
  if (platform !== 'win32') {
    return { problems: [], directory: null, linker: null }
  }
  const resolved = resolveMsvcLinker({ env, exists })
  if (resolved.problems.length) {
    return { problems: resolved.problems, directory: null, linker: null }
  }
  const problems = []
  const probe = probeLinker(resolved.linker, exists, spawn)
  if (!probe.ok) {
    problems.push(`MSVC x64 linker verification failed: ${probe.detail}.`)
  }
  const first = firstLinkerInPath({ env, exists })
  if (!first) {
    problems.push('PATH contains no link.exe; rustc cannot link the MSVC target.')
  } else if (first.toLowerCase() !== resolved.linker.toLowerCase()) {
    problems.push(`PATH resolves link.exe to ${first}, expected ${resolved.linker}.`)
  }
  return { problems, directory: resolved.directory, linker: resolved.linker, pathLinker: first }
}

/** The GITHUB_PATH line that Git Bash prepares for the next step's Windows child processes. */
export function windowsLinkerPathEntry({ env = process.env, exists = existsSync } = {}) {
  return resolveMsvcLinker({ env, exists }).directory ?? null
}

function main() {
  const { problems, directory } = collectWindowsLinkerProblems()
  if (problems.length) {
    for (const problem of problems) {
      console.error(`::error::${problem}`)
    }
    process.exitCode = 1
    return
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ directory }, null, 2))
    return
  }
  console.log(directory)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
