#!/usr/bin/env node
// Programmatic electron-builder invocation that injects NSIS defines through the real
// PackagerOptions.effectiveOptionComputed hook (a Packager option, not a Configuration key).

import { existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Arch, Platform } from 'app-builder-lib'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = resolve(import.meta.dirname, '../../..')
const { applyRecoveryNsisDefines } = require('./orcab-nsis-payload.cjs')

export function collectRunnerProblems({ config, env = process.env } = {}) {
  const problems = []
  if (env.ORCA_FORK_RELEASE !== '1') {
    problems.push('ORCA_FORK_RELEASE=1 is required for the Fork NSIS build.')
  }
  if (config?.productName !== 'Orcab') {
    problems.push('The loaded configuration is not the Windows x64 Fork Orcab shape.')
  }
  if ('effectiveOptionComputed' in (config ?? {})) {
    problems.push('effectiveOptionComputed must not appear in the configuration object.')
  }
  return problems
}

export async function runElectronBuilderFork({
  root = ROOT,
  env = process.env,
  buildImpl,
  loadConfig = () => require(resolve(root, 'config/electron-builder.config.cjs'))
} = {}) {
  const config = loadConfig()
  const problems = collectRunnerProblems({ config, env })
  if (problems.length > 0) {
    throw new Error(problems.join(' '))
  }
  const build = buildImpl ?? (await import('electron-builder')).build
  await build({
    config,
    publish: 'never',
    targets: new Map([[Platform.WINDOWS, new Map([[Arch.x64, ['nsis']]])]]),
    effectiveOptionComputed: async ([defines, commands]) => {
      const result = applyRecoveryNsisDefines([defines, commands], { root, forkRelease: true })
      if (!result.ok) {
        throw new Error(result.problems.join(' '))
      }
      // The normal single-file NSIS path must embed the app archive; a missing APP_64 produces a stub.
      const archive = defines.APP_64
      if (
        typeof archive !== 'string' ||
        !existsSync(archive) ||
        statSync(archive).size < 100 * 1024 * 1024
      ) {
        throw new Error(
          'The NSIS build has no embedded x64 application archive; refusing a stub installer.'
        )
      }
      return false
    }
  })
  return { ok: true }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runElectronBuilderFork().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
