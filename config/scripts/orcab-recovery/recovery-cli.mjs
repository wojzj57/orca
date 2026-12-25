#!/usr/bin/env node
// Independent Orcab recovery entry. Lives outside app.asar, user data and the updater cache.
// Offline only: no fetch, no Electron, no in-use Orca process, no registry/process mutation
// unless the explicitly injected host adapter performs it after every gate has passed.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  RECOVERY_ROOT_NAME,
  createRecoveryHost,
  createStateStore,
  runRecoveryEntry
} from './recovery-entry.mjs'
import { collectOfficialBaselineIdentityProblems, sha256Of } from './offline-package.mjs'

const USAGE = `Orcab Recovery (offline)
  node recovery-cli.mjs list [--recovery-root <dir>]
  node recovery-cli.mjs status [--recovery-root <dir>]
  node recovery-cli.mjs run --target <official|previousFork> [--recovery-root <dir>] [--confirm <token-file>]
  node recovery-cli.mjs cancel [--recovery-root <dir>]
  node recovery-cli.mjs verify-package --manifest <file> --installer <file> --installed-version <version>
`

function parseArgs(argv) {
  const options = { mode: 'status', argv }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (['list', 'status', 'run', 'cancel', 'verify-package'].includes(arg)) {
      options.mode = arg
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg.startsWith('--') && argv[index + 1] !== undefined) {
      options[arg.slice(2)] = argv[index + 1]
      index += 1
    }
  }
  return options
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function usage() {
  return USAGE
}

function recoveryRoot(opts) {
  const explicit = opts['recovery-root']
  if (explicit) {
    return resolve(explicit)
  }
  const local = process.env.LOCALAPPDATA
  return local ? join(local, RECOVERY_ROOT_NAME) : null
}

/** Production host ports are loaded from an explicit, local adapter module; never from a manifest. */
async function loadProductionHost(root, options) {
  const adapterPath = options['host-adapter']
  if (!adapterPath) {
    return {
      ok: false,
      problem:
        'No --host-adapter was supplied; the recovery entry will not touch the registry, processes or installers.'
    }
  }
  let module
  try {
    module = await import(pathToFileURL(resolve(adapterPath)).href)
  } catch (error) {
    return { ok: false, problem: `Cannot load host adapter: ${error.message}` }
  }
  if (typeof module.createOrcabRecoveryHost !== 'function') {
    return { ok: false, problem: 'Host adapter exports no createOrcabRecoveryHost factory.' }
  }
  const result = await module.createOrcabRecoveryHost({
    recoveryRoot: root,
    entryDir: import.meta.dirname
  })
  if (!result?.ok || !result.host || !result.paths || !result.dataAdapter || !result.store) {
    return { ok: false, problem: 'Host adapter did not supply host, paths, dataAdapter and store.' }
  }
  if (result.dataAdapter.productionReady !== true) {
    return { ok: false, problem: 'Host adapter did not supply the production data adapter.' }
  }
  return { ok: true, ...result }
}

function print(value) {
  process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`)
}

async function main(argv) {
  const opts = parseArgs(argv)
  if (opts.help) {
    print(usage())
    return 0
  }
  const root = recoveryRoot(opts)
  if (!root) {
    print('LOCALAPPDATA is unavailable; pass an explicit --recovery-root.')
    return 1
  }
  if (!existsSync(root)) {
    mkdirSync(root, { recursive: true })
  }
  if (opts.mode === 'verify-package') {
    const manifest = readJson(opts.manifest)
    const bytes = opts.installer && existsSync(opts.installer) ? readFileSync(opts.installer) : null
    const problems = collectOfficialBaselineIdentityProblems({
      pkg: manifest,
      installedVersion: opts['installed-version'] ?? manifest?.installedVersion
    })
    if (bytes && manifest) {
      const digest = sha256Of(bytes)
      if (digest !== manifest.sha256) {
        problems.push('Installer bytes do not match the manifest SHA-256.')
      }
      if (bytes.length !== manifest.bytes) {
        problems.push('Installer size does not match the manifest.')
      }
    } else {
      problems.push('No installer bytes were supplied for offline verification.')
    }
    print({ ok: problems.length === 0, problems })
    return problems.length === 0 ? 0 : 1
  }
  if (opts.mode === 'list') {
    const packages = readJson(join(root, 'packages', 'inventory.json'))
    const state = readJson(join(root, 'recovery-state.json'))
    print({
      targets: (packages?.packages ?? [])
        .filter((pkg) => pkg.verified === true)
        .map((pkg) => ({
          id: pkg.kind === 'officialBaseline' ? 'official' : 'previousFork',
          version: pkg.version,
          capturedAt: pkg.capturedAt,
          signature: pkg.signature,
          sha256: pkg.sha256
        })),
      state: state ? { step: state.step, result: state.result, refusal: state.refusal } : null
    })
    return 0
  }
  if (opts.mode === 'status' && !existsSync(join(root, 'recovery-state.json'))) {
    print({ ok: true, mode: 'status', state: null, problems: [] })
    return 0
  }
  const loaded = await loadProductionHost(root, opts)
  if (!loaded.ok) {
    if (opts.confirm || opts.mode === 'run') {
      print({ ok: false, code: 'incomplete-inventory', details: [loaded.problem] })
      return 1
    }
    const store = createStateStore({
      read: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
      write: (path, bytes) => writeFileSync(path, bytes)
    })
    const result = await runRecoveryEntry({
      mode: opts.mode,
      targetId: opts.target,
      paths: loaded.paths ?? {
        recoveryRoot: root,
        userDataPath: join(process.env.APPDATA ?? root, 'Orca'),
        orcaHome: join(process.env.USERPROFILE ?? root, '.orca'),
        installDir: dirname(resolve(root))
      },
      host: createRecoveryHost({ registry: { readError: 'No host adapter' } }),
      dataAdapter: null,
      store
    })
    print(result)
    return result.ok ? 0 : 1
  }
  const confirmation = opts.confirm ? readJson(opts.confirm) : null
  const result = await runRecoveryEntry({
    mode: opts.mode,
    targetId: opts.target,
    operationId: opts['operation-id'],
    confirmation,
    paths: loaded.paths,
    host: loaded.host,
    dataAdapter: loaded.dataAdapter,
    store: loaded.store
  })
  if (result.code === 'confirmation-required' && result.confirmation) {
    print({
      ok: false,
      code: result.code,
      confirmation: result.confirmation,
      message:
        'Compatibility requires an explicit confirmation bound to the target, recovery point, differences and sealed latest data.'
    })
    return 2
  }
  print(result)
  return result.ok ? 0 : 1
}

export { parseArgs, recoveryRoot }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code
    })
    .catch((error) => {
      print({ ok: false, code: 'incomplete-inventory', details: [error.message] })
      process.exitCode = 1
    })
}
