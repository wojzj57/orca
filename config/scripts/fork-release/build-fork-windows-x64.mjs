#!/usr/bin/env node
// Real local/Windows-CI packaging: unsigned Windows x64 NSIS only, with in-app version, architecture, signature and hash evidence.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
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
import { assertUtcReleaseDate, resolveBuildSourceTag } from './fork-build-contract.mjs'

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

async function packageInstaller({ env, root, version, skipInstall, lane, tag }) {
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
  const { assembleRecoveryPayload, verifyAssembledInstaller } =
    await import('../orcab-recovery/assemble-fork-recovery.mjs')
  const payload = assembleRecoveryPayload({ root })
  if (!payload.ok) {
    throw new Error(`Recovery payload assembly failed: ${payload.problems.join('; ')}`)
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
  // Programmatic build injects NSIS recovery defines via real PackagerOptions hook; publish never.
  runBootstrap(process.execPath, ['config/scripts/orcab-recovery/run-electron-builder-fork.mjs'], {
    env
  })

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
  // a-series ships one manual installer; only b publishes the v1 manifest asset set.
  const updaterManifest = join(dist, 'latest.yml')
  if (lane === 'a' && existsSync(updaterManifest)) {
    throw new Error('A public update manifest must not be packaged by this pipeline.')
  }
  const packagedUpdateConfig = join(dist, 'win-unpacked/resources/app-update.yml')
  const { assertForkUpdateFeed } = await import('./fork-update-feed-contract.mjs')
  assertForkUpdateFeed(readFileSync(packagedUpdateConfig, 'utf8'))
  const verdict = verifyAssembledInstaller({ root, tag })
  if (!verdict.ok) {
    throw new Error(
      `Assembled installer failed static verification: ${verdict.problems.join('; ')}`
    )
  }
  const {
    verifyWindowsInstallerArchive
  } = require('../desktop-distribution/windows/verify-windows-installer-archive.cjs')
  await verifyWindowsInstallerArchive(verdict.asarEvidence.archive)
  return { dist: join(root, 'dist'), packagedVersion }
}

async function build(
  tag,
  expectedCommit,
  {
    workflowEnv = process.env,
    packaging = packageInstaller,
    checkoutCommit,
    packageVersion,
    signatureReader = readPayloadSignatures,
    runtime = { platform: process.platform, arch: process.arch }
  } = {}
) {
  const parsed = parseReleaseTag(tag)
  if (!parsed) {
    throw new Error(
      'Usage: node build-fork-windows-x64.mjs <vX.Y.Z-aN|vX.Y.Z-bN> <expected-commit> [--skip-install]'
    )
  }
  if (!SHA_PATTERN.test(expectedCommit ?? '')) {
    throw new Error('Expected commit must be a full 40-character SHA.')
  }
  if (runtime.platform !== 'win32' || runtime.arch !== 'x64') {
    throw new Error('Windows x64 packaging requires a Windows x64 runner and x64 Node.js.')
  }
  const commit = checkoutCommit
    ? checkoutCommit()
    : runBootstrap('git', ['rev-parse', 'HEAD'], { stdio: 'pipe' })
  if (commit !== expectedCommit) {
    throw new Error(`Checkout ${commit} does not match expected commit ${expectedCommit}.`)
  }
  const { version: baseVersion } = packageVersion
    ? packageVersion()
    : JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (baseVersion !== parsed.baseVersion) {
    throw new Error(`package.json version ${baseVersion} does not match tag ${tag}.`)
  }
  const version = parsed.version
  // Fail before any expensive packaging when the workflow handoff is incomplete.
  resolveBuildSourceTag({ tag, env: workflowEnv })

  const env = {
    ...workflowEnv,
    ORCA_FORK_RELEASE: '1',
    ORCA_LOCAL_BUILD_VERSION: version,
    ORCA_BUILD_COMMIT: commit,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_PNPM_GLOBAL_VIRTUAL_STORE: '0',
    ORCA_REUSE_PREPARED_NATIVE_RUNTIME: '1',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false'
  }
  const { dist, packagedVersion } = await packaging({
    env,
    root,
    version,
    tag,
    lane: parsed.lane,
    skipInstall: workflowEnv.ORCA_FORK_SKIP_INSTALL === '1'
  })
  const installer = join(dist, FORK_INSTALLER_NAME)
  const [installerSignature, appSignature] = signatureReader(dist, [FORK_INSTALLER_NAME, appPath])
  if (installerSignature.status !== 'NotSigned' || appSignature.status !== 'NotSigned') {
    throw new Error('This pipeline only ships unsigned Windows installers.')
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(installer)) {
    hash.update(chunk)
  }
  const sha256 = hash.digest('hex')
  const releaseDate = new Date().toISOString()
  const evidence = {
    tag,
    commit,
    version: packagedVersion,
    target: FORK_BUILD_TARGET,
    file: FORK_INSTALLER_NAME,
    bytes: statSync(installer).size,
    sha256,
    installerSignature: installerSignature.status,
    installerSigner: installerSignature.signerSubject,
    appSignature: appSignature.status,
    architecture: 'x64',
    publicUpdates: 'disabled',
    updateFeed: 'https://127.0.0.1/fork-updates-disabled/',
    releaseDate
  }
  const handoff = resolveBuildSourceTag({ tag, env: workflowEnv })
  if (handoff.tag !== tag || handoff.commit !== commit) {
    throw new Error('Workflow package step identity differs from the build arguments.')
  }
  const { assertBuilderOutput, assertBuildArtifactTree, writeBuildManifestAssets } =
    await import('./fork-build-artifacts.mjs')
  assertBuilderOutput(readdirSync(dist), { lane: parsed.lane })
  writeBuildManifestAssets({
    dist,
    lane: parsed.lane,
    tag,
    version: packagedVersion,
    commit,
    sourceTag: handoff.sourceTag,
    releaseDate: assertUtcReleaseDate(releaseDate),
    write: writeFileSync
  })
  assertBuildArtifactTree(readdirSync(dist), { lane: parsed.lane })
  const json = JSON.stringify(evidence, null, 2)
  writeFileSync(join(dist, FORK_EVIDENCE_NAME), `${json}\n`)
  console.log(json)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  build(process.argv[2], process.argv[3], {
    workflowEnv: {
      ...process.env,
      ORCA_FORK_SKIP_INSTALL: process.argv.includes('--skip-install') ? '1' : undefined
    }
  }).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

export { build }
