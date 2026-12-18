#!/usr/bin/env node
// Real local/Windows-CI packaging: unsigned Windows x64 NSIS only, with in-app version, architecture, signature and hash evidence.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  createReadStream,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPeMachine, PE_MACHINE } from '../native-build/windows/windows-pe-machine.cjs'
import { resolvePnpmCliInvocation } from '../tool-invocation/pnpm-cli-invocation.mjs'
import { describeProcessFailure } from '../tool-invocation/process-failure-message.mjs'
import { readPayloadSignatures } from '../desktop-distribution/windows/verify-windows-payload-signatures.mjs'
import {
  FORK_BUILD_TARGET,
  FORK_EVIDENCE_NAME,
  FORK_INSTALLER_NAME,
  parseReleaseTag
} from './fork-release-policy.mjs'

const root = resolve(import.meta.dirname, '../../..')
const require = createRequire(import.meta.url)
const appPath = 'win-unpacked/Orca.exe'
const SHA_PATTERN = /^[a-f0-9]{40}$/

function runBootstrap(program, args, options = {}) {
  const result = spawnSync(program, args, {
    cwd: root,
    windowsHide: true,
    encoding: 'utf8',
    stdio: 'inherit',
    ...options
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`${program} ${args.join(' ')} failed (${result.signal ?? result.status}).`)
  }
  return result.stdout?.trim()
}

async function build(tag, expectedCommit, { skipInstall = false } = {}) {
  const parsed = parseReleaseTag(tag)
  if (!parsed) {
    throw new Error(
      'Usage: node build-fork-windows-x64.mjs <vX.Y.Z-aN|vX.Y.Z-bN> <expected-commit> [--skip-install]'
    )
  }
  if (!SHA_PATTERN.test(expectedCommit ?? '')) {
    throw new Error('Expected commit must be a full 40-character SHA.')
  }
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Windows x64 packaging requires a Windows x64 runner and x64 Node.js.')
  }
  const commit = runBootstrap('git', ['rev-parse', 'HEAD'], { stdio: 'pipe' })
  if (commit !== expectedCommit) {
    throw new Error(`Checkout ${commit} does not match expected commit ${expectedCommit}.`)
  }
  const { version: baseVersion } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (baseVersion !== parsed.baseVersion) {
    throw new Error(`package.json version ${baseVersion} does not match tag ${tag}.`)
  }
  const version = parsed.version

  const env = {
    ...process.env,
    ORCA_FORK_RELEASE: '1',
    ORCA_LOCAL_BUILD_VERSION: version,
    ORCA_BUILD_COMMIT: commit,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_PNPM_GLOBAL_VIRTUAL_STORE: '0',
    ORCA_REUSE_PREPARED_NATIVE_RUNTIME: '1',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false'
  }
  const pnpm = resolvePnpmCliInvocation()
  if (!skipInstall) {
    runBootstrap(
      pnpm.command,
      [...pnpm.prefixArgs, 'install', '--frozen-lockfile', '--ignore-scripts'],
      {
        env,
        shell: pnpm.shell
      }
    )
  }
  runBootstrap(pnpm.command, [...pnpm.prefixArgs, 'run', 'build:packages'], {
    env,
    shell: pnpm.shell
  })

  const { runProcessSync } = await import('@orca/process-host')
  function run(program, args, stdio = 'inherit') {
    const result = runProcessSync({
      program,
      args,
      cwd: root,
      env,
      stdio,
      timeoutMs: null,
      windowsHide: true
    })
    if (result.code !== 0) {
      throw new Error(`${program} ${args.join(' ')} failed: ${describeProcessFailure(result)}`)
    }
    return result.stdout.trim()
  }
  const runPnpm = (...args) => run(pnpm.command, [...pnpm.prefixArgs, ...args])

  const bunManifest = require.resolve('bun/package.json')
  const bunBinary = createRequire(bunManifest).resolve('@oven/bun-windows-x64/bin/bun.exe')
  const bunEntrypoint = join(dirname(bunManifest), 'bin/bun.exe')
  copyFileSync(bunBinary, bunEntrypoint)
  const pinnedBun = readFileSync(join(root, 'config/.bun-version'), 'utf8').trim()
  const installedBun = run(bunEntrypoint, ['--version'], 'pipe')
  const pinnedCore = pinnedBun.split('.').slice(0, 3)
  const installedCore = installedBun.split('.').slice(0, 3)
  if (
    installedCore[0] !== pinnedCore[0] ||
    installedCore[1] !== pinnedCore[1] ||
    Number(installedCore[2]) < Number(pinnedCore[2])
  ) {
    throw new Error(`The Bun binary ${installedBun} is older than the repository pin ${pinnedBun}.`)
  }
  if (!skipInstall) {
    runPnpm('--dir', 'mobile', 'install', '--frozen-lockfile')
  }
  run(process.execPath, [
    'config/scripts/native-build/node-addons/ensure-native-runtime.mjs',
    '--runtime=electron'
  ])
  // verify:computer-native runs Linux-only Python tests on Windows runners; skip that gate here.
  runPnpm('run', 'build:wsl-guest')
  runPnpm('run', 'build:native')
  runPnpm('run', 'build:cli')
  runPnpm('run', 'build:electron-vite')
  runPnpm('run', 'verify:built-skills-cli')
  runPnpm('run', 'build:web-from-renderer:manifest')
  runPnpm('run', 'build:mobile-web')
  // A previous package in dist/ is not an input to this build; electron-builder otherwise
  // carries stale payload into the next NSIS archive.
  const { rmSync } = await import('node:fs')
  rmSync(join(root, 'dist'), { recursive: true, force: true })
  runPnpm(
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--win',
    'nsis',
    '--x64',
    '--publish',
    'never'
  )

  const dist = join(root, 'dist')
  if (readPeMachine(join(dist, appPath)) !== PE_MACHINE.x64) {
    throw new Error('Packaged Orca.exe must be x64.')
  }
  const { version: packagedVersion } = JSON.parse(
    readFileSync(join(dist, 'win-unpacked/resources/app.asar.unpacked/out/package.json'), 'utf8')
  )
  if (packagedVersion !== version) {
    throw new Error(`Expected packaged version ${version}, found ${packagedVersion}.`)
  }
  // No public update feed: electron-builder's generic provider emits no latest.yml.
  const updaterManifest = join(dist, 'latest.yml')
  if (existsSync(updaterManifest)) {
    throw new Error('A public update manifest must not be packaged by this pipeline.')
  }
  const packagedUpdateConfig = join(dist, 'win-unpacked/resources/app-update.yml')
  const updateFeed = readFileSync(packagedUpdateConfig, 'utf8')
  if (
    !/^url: https:\/\/127\.0\.0\.1\/fork-updates-disabled\/$/m.test(updateFeed) ||
    !/^provider: generic$/m.test(updateFeed)
  ) {
    throw new Error('Packaged app-update.yml must be an inert local-only generic feed.')
  }
  if (/stablyai|github\.com|releases\/latest/i.test(updateFeed)) {
    throw new Error('Packaged app-update.yml still references a public release feed.')
  }
  const installer = join(dist, FORK_INSTALLER_NAME)
  const [installerSignature, appSignature] = readPayloadSignatures(dist, [
    FORK_INSTALLER_NAME,
    appPath
  ])
  if (installerSignature.status !== 'NotSigned' || appSignature.status !== 'NotSigned') {
    throw new Error('This pipeline only ships unsigned Windows installers.')
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(installer)) {
    hash.update(chunk)
  }
  const evidence = {
    tag,
    commit,
    version: packagedVersion,
    target: FORK_BUILD_TARGET,
    file: FORK_INSTALLER_NAME,
    bytes: statSync(installer).size,
    sha256: hash.digest('hex'),
    installerSignature: installerSignature.status,
    installerSigner: installerSignature.signerSubject,
    appSignature: appSignature.status,
    architecture: 'x64',
    publicUpdates: 'disabled',
    updateFeed: 'https://127.0.0.1/fork-updates-disabled/'
  }
  const json = JSON.stringify(evidence, null, 2)
  writeFileSync(join(dist, FORK_EVIDENCE_NAME), `${json}\n`)
  console.log(json)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  build(process.argv[2], process.argv[3], {
    skipInstall: process.argv.includes('--skip-install')
  }).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

export { build }
