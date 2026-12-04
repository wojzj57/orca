import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { readPeMachine, PE_MACHINE } from '../../native-build/windows/windows-pe-machine.cjs'
import { resolvePnpmCliInvocation } from '../../tool-invocation/pnpm-cli-invocation.mjs'
import { describeProcessFailure } from '../../tool-invocation/process-failure-message.mjs'
import { readPayloadSignatures } from './verify-windows-payload-signatures.mjs'

const root = resolve(import.meta.dirname, '../../../..')
const require = createRequire(import.meta.url)
const installerName = 'orca-windows-setup.exe'
const appPath = 'win-unpacked/Orca.exe'

function runBootstrap(program, args, options = {}) {
  // A clean checkout needs these commands before @orca/process-host can be loaded.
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

async function build(tag, expectedCommit) {
  if (!tag || !expectedCommit) {
    throw new Error('Usage: node build-fork-windows-x64.mjs <tag> <expected-commit>')
  }
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Windows x64 packaging requires a Windows x64 runner and x64 Node.js.')
  }

  const { version: baseVersion } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const verificationPrefix = `fork-step1-v${baseVersion}.`
  const releasePrefix = `v${baseVersion}-block-`
  const prefix = [verificationPrefix, releasePrefix].find((candidate) => tag.startsWith(candidate))
  const block = prefix && tag.slice(prefix.length)
  if (!block || !/^[1-9][0-9]*$/.test(block)) {
    throw new Error(`Expected ${releasePrefix}<number> or ${verificationPrefix}<number>.`)
  }
  const version = `${baseVersion}-block-${block}`
  const commit = runBootstrap('git', ['rev-parse', 'HEAD'], { stdio: 'pipe' })
  if (
    commit !== expectedCommit ||
    commit !== runBootstrap('git', ['rev-parse', `refs/tags/${tag}^{commit}`], { stdio: 'pipe' })
  ) {
    throw new Error('The checkout, expected commit, and package tag must match.')
  }

  const env = {
    ...process.env,
    ORCA_LOCAL_BUILD_VERSION: version,
    ORCA_BUILD_COMMIT: commit,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_PNPM_GLOBAL_VIRTUAL_STORE: '0',
    ORCA_REUSE_PREPARED_NATIVE_RUNTIME: '1',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false'
  }
  const pnpm = resolvePnpmCliInvocation()
  runBootstrap(
    pnpm.command,
    [...pnpm.prefixArgs, 'install', '--frozen-lockfile', '--ignore-scripts'],
    {
      env,
      shell: pnpm.shell
    }
  )
  runBootstrap(pnpm.command, [...pnpm.prefixArgs, 'run', 'build:packages'], {
    env,
    shell: pnpm.shell
  })

  const { runProcessSync } = await import('@orca/process-host')
  function run(program, args, stdio = 'inherit') {
    const result = runProcessSync({ program, args, cwd: root, env, stdio, timeoutMs: null })
    if (result.code !== 0) {
      throw new Error(`${program} ${args.join(' ')} failed: ${describeProcessFailure(result)}`)
    }
    return result.stdout.trim()
  }
  const runPnpm = (...args) => run(pnpm.command, [...pnpm.prefixArgs, ...args])

  // Reuse the locked binary without Bun's postinstall moving it out of its platform package.
  const bunManifest = require.resolve('bun/package.json')
  const bunBinary = createRequire(bunManifest).resolve('@oven/bun-windows-x64/bin/bun.exe')
  const bunEntrypoint = join(dirname(bunManifest), 'bin/bun.exe')
  copyFileSync(bunBinary, bunEntrypoint)
  const pinnedBun = readFileSync(join(root, 'config/.bun-version'), 'utf8').trim()
  if (run(bunEntrypoint, ['--version'], 'pipe') !== pinnedBun) {
    throw new Error('The Bun binary does not match the repository pin.')
  }

  runPnpm('--dir', 'mobile', 'install', '--frozen-lockfile')
  run(process.execPath, [
    'config/scripts/native-build/node-addons/ensure-native-runtime.mjs',
    '--runtime=electron'
  ])
  runPnpm('run', 'build:release')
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

  const installer = join(dist, installerName)
  const [installerSignature, appSignature] = readPayloadSignatures(dist, [installerName, appPath])
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(installer)) {
    hash.update(chunk)
  }
  const evidence = {
    tag,
    commit,
    version: packagedVersion,
    target: 'win32-x64-nsis',
    file: installerName,
    bytes: statSync(installer).size,
    sha256: hash.digest('hex'),
    installerSignature: installerSignature.status,
    installerSigner: installerSignature.signerSubject,
    appSignature: appSignature.status
  }
  const json = JSON.stringify(evidence, null, 2)
  writeFileSync(join(dist, 'windows-x64-build.json'), `${json}\n`)
  console.log(json)
}

try {
  await build(process.argv[2], process.argv[3])
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
