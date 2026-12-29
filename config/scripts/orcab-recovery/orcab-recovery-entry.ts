import { cachedTargetState, historyNotice } from './recovery-history.mjs'
import { nextOfficialProblem } from './next-recovery.mjs'
// Standalone recovery entry compiled with the repo's pinned Bun into a self-contained exe.
// Production uses only the built-in trusted Windows host and the packaged data adapter.

import { createDataAdapterRuntime } from './data-adapter-runtime.mjs'
import {
  createWindowsSystemHost,
  createStateStore,
  readJson,
  runProcess,
  RECOVERY_PACKAGES_DIR
} from './windows-system-host.mjs'
import { readWindowsInstallerContext } from './windows-installer-context.mjs'
import { runRecoveryEntry } from './recovery-entry.mjs'
import { cancelInstall } from './install-cancellation.mjs'
import { readEvidence, GUARD_FILE_NAME } from './recovery-evidence.mjs'
import { installerCommand } from './install-preflight.mjs'
import { ORCAB_INSTALL_MODE_ENV } from '../../../src/shared/orcab-recovery/recovery-root'
import { join } from 'node:path'

const MODES = [
  'list',
  'status',
  'run',
  'cancel',
  'cancel-install',
  'self-check',
  'preflight',
  'verify-install-dir',
  'complete-install',
  'ui'
]

function parseArgs(argv: string[]) {
  const options: Record<string, string | boolean> = { mode: 'status' }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (MODES.includes(arg)) {
      options.mode = arg
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg.startsWith('--') && argv[i + 1] !== undefined) {
      options[arg.slice(2)] = argv[i + 1]
      i += 1
    }
  }
  return options
}

function print(value: unknown) {
  process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`)
}

function printInstallerResult(
  opts: ReturnType<typeof parseArgs>,
  result: { ok: boolean; code?: string; reason?: string; details?: string[] }
) {
  if (opts.nsis === '1' && !result.ok) {
    const reason = result.details?.join(' ') || result.reason || result.code || 'Unknown error'
    print(reason.replace(/\s+/g, ' ').trim().slice(0, 400))
  } else {
    print(result)
  }
}

function usage() {
  return `Orcab Recovery (standalone, offline)
  ui (default graphical entry from the Start Menu)
  status | list | self-check | preflight | verify-install-dir
  run --target <official|previousFork> [--confirm <file>]
  cancel --session <session> --operation-id <id> --token <suspension token>
`
}

async function main(argv: string[], system = {}) {
  const opts = parseArgs(argv)
  if (opts.help) {
    print(usage())
    return 0
  }
  const adapter = await createDataAdapterRuntime({
    entryRoot: import.meta.dir,
    load: async () => import('./data-bridge.mjs')
  })
  const context =
    process.platform === 'win32' ? await readWindowsInstallerContext(runProcess) : null
  const built = createWindowsSystemHost({ ...context, ...system, adapter })
  if (!built.ok) {
    printInstallerResult(opts, { ok: false, code: 'incomplete-inventory', reason: built.reason })
    return 1
  }
  const { host, paths } = built
  const store = await createStateStore(paths.recoveryRoot, {
    inspectTerminal: (state: unknown, operation: unknown) =>
      adapter.inspectTerminal({ state, operation, paths })
  })

  async function selfCheck() {
    const { collectHostProblems } = await import('./recovery-engine.mjs')
    const { ENTRY_POINTS } = await import('./data-adapter-runtime.mjs')
    const bridge = await import('./data-bridge.mjs')
    const adapter = bridge.createOrcabDataAdapter?.()
    const missing = [
      ...(adapter
        ? ENTRY_POINTS.filter((name) => typeof adapter[name] !== 'function')
        : ['createOrcabDataAdapter']),
      ...collectHostProblems(host)
    ]
    const sqliteOk = (() => {
      try {
        const { DatabaseSync } = require('node:sqlite')
        const db = new DatabaseSync(':memory:')
        db.exec("CREATE TABLE t (a TEXT); INSERT INTO t VALUES ('ok')")
        const value = db.prepare('SELECT a FROM t').get()
        db.close()
        return value?.a === 'ok'
      } catch {
        return false
      }
    })()
    const ok = Boolean(missing.length === 0 && sqliteOk && adapter?.fs && adapter?.freeSpace)
    print({
      ok,
      runtime: 'bun-compiled',
      bun: typeof Bun !== 'undefined' ? Bun.version : null,
      entryDir: import.meta.dir,
      recoveryRoot: paths.recoveryRoot,
      installMode: process.env[ORCAB_INSTALL_MODE_ENV] ?? 'current',
      missing,
      sqliteOk,
      realFs: Boolean(adapter?.fs),
      realFreeSpace: Boolean(adapter?.freeSpace),
      hostAdapter: 'built-in-windows-system-host',
      network: 'not-used'
    })
    return ok ? 0 : 1
  }
  async function listTargets() {
    const inventory = await readJson(
      join(paths.recoveryRoot, RECOVERY_PACKAGES_DIR, 'inventory.json')
    )
    const state = await store.load()
    const unavailable = await nextOfficialProblem(state, paths, adapter)
    const targets = (inventory?.packages ?? [])
      .filter(
        (pkg: Record<string, unknown>) =>
          state?.result === 'in-progress' ||
          pkg.kind !== 'verifiedFork' ||
          pkg.sha256 !== inventory?.installed?.sha256
      )
      .map((pkg: Record<string, unknown>) => ({
        id: pkg.kind === 'officialBaseline' ? 'official' : 'previousFork',
        ...cachedTargetState(state, pkg, unavailable),
        version: pkg.version,
        capturedAt: pkg.capturedAt,
        signature: pkg.signature,
        sha256: pkg.sha256,
        time: pkg.capturedAt
      }))
    print({
      targets,
      ...(historyNotice(state) ? { notice: historyNotice(state) } : {}),
      differences: state?.compatibility?.differences ?? [],
      state: state ? { step: state.step, result: state.result, refusal: state.refusal } : null
    })
    return 0
  }
  if (opts.mode === 'self-check') {
    return selfCheck()
  }
  if (opts.mode === 'list') {
    return listTargets()
  }

  if (!adapter.ok || adapter.productionReady !== true) {
    printInstallerResult(opts, {
      ok: false,
      code: 'adapter-missing',
      details: [adapter.reason ?? 'No packaged data adapter.']
    })
    return 1
  }

  if (['preflight', 'verify-install-dir', 'complete-install'].includes(String(opts.mode))) {
    const result = await installerCommand({ opts, paths, host, adapter })
    printInstallerResult(opts, result)
    return result.ok ? 0 : 1
  }

  if (
    opts.mode === 'cancel-install' ||
    (opts.mode === 'cancel' &&
      (opts.installer || readEvidence(join(paths.recoveryRoot, GUARD_FILE_NAME))))
  ) {
    const result = await cancelInstall({
      opts,
      paths,
      host,
      adapter,
      abandoned: opts.mode === 'cancel' && !opts.session
    })
    print(result)
    return result.ok ? 0 : 1
  }
  if (opts.mode === 'ui') {
    const { runRecoveryUIHost } = await import('./recovery-ui-host.mjs')
    const result = await runRecoveryUIHost({ host, paths, adapter, store })
    print(result)
    return result.ok ? 0 : 1
  }

  if (opts.mode === 'run') {
    const registration = await host.inspectRegistrations()
    if (!registration.ok) {
      return 1
    }
  }
  const confirmation = opts.confirm ? await readJson(String(opts.confirm)) : null
  if (opts.confirm && !confirmation) {
    print({ ok: false, code: 'incomplete-inventory', details: ['Confirmation is unreadable.'] })
    return 1
  }
  const result = await runRecoveryEntry({
    mode: String(opts.mode),
    session: opts.session ?? confirmation?.session,
    operationId: opts['operation-id'] ?? confirmation?.operationId,
    token: opts.token ?? confirmation?.suspensionToken,
    targetId: opts.target,
    paths,
    host,
    dataAdapter: adapter,
    store,
    confirmation
  })
  if (result.code === 'confirmation-required' && result.confirmation) {
    print({
      ok: false,
      code: result.code,
      message:
        'Explicit confirmation must bind the target, recovery point, differences and sealed latest data.',
      confirmation: {
        ...result.confirmation,
        session: result.state?.session,
        operationId: result.state?.operationId,
        suspensionToken: result.state?.suspension?.token
      }
    })
    return 2
  }
  print(result)
  return result.ok ? 0 : 1
}

export { parseArgs, main }

if (import.meta.main) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code
    })
    .catch((error: unknown) => {
      printInstallerResult(parseArgs(process.argv.slice(2)), {
        ok: false,
        code: 'incomplete-inventory',
        details: [error instanceof Error ? error.message : String(error)]
      })
      process.exitCode = 1
    })
}
