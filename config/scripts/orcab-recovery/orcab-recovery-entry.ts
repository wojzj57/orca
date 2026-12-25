// Standalone recovery entry compiled with the repo's pinned Bun into a self-contained exe.
// Production uses only the built-in trusted Windows host and the packaged data adapter.

import { createDataAdapterRuntime } from './data-adapter-runtime.mjs'
import {
  createWindowsSystemHost,
  createStateStore,
  readJson,
  RECOVERY_PACKAGES_DIR
} from './windows-system-host.mjs'
import { runRecoveryEntry } from './recovery-entry.mjs'
import { join } from 'node:path'

const MODES = ['list', 'status', 'run', 'cancel', 'self-check', 'preflight', 'ui']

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

function usage() {
  return `Orcab Recovery (standalone, offline)
  ui (default graphical entry from the Start Menu)
  status | list | self-check | preflight
  run --target <official|previousFork> [--confirm <file>] [--yes]
  cancel
`
}

async function main(argv: string[]) {
  const opts = parseArgs(argv)
  if (opts.help) {
    print(usage())
    return 0
  }
  const built = createWindowsSystemHost({
    env: {
      ...process.env,
      LOCALAPPDATA: process.env.LOCALAPPDATA ?? join(process.cwd(), '.localappdata'),
      APPDATA: process.env.APPDATA ?? join(process.cwd(), '.appdata'),
      USERPROFILE: process.env.USERPROFILE ?? join(process.cwd(), '.userprofile'),
      ProgramFiles: process.env.ProgramFiles ?? join(process.cwd(), '.programfiles')
    }
  })
  if (!built.ok) {
    print({ ok: false, code: 'incomplete-inventory', details: [built.reason] })
    return 1
  }
  const { host, paths } = built
  const store = await createStateStore(paths.recoveryRoot)

  if (opts.mode === 'self-check') {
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
    const ok = missing.length === 0 && sqliteOk && adapter?.fs && adapter?.freeSpace
    print({
      ok,
      runtime: 'bun-compiled',
      bun: typeof Bun !== 'undefined' ? Bun.version : null,
      entryDir: import.meta.dir,
      recoveryRoot: paths.recoveryRoot,
      missing,
      sqliteOk,
      realFs: Boolean(adapter?.fs),
      realFreeSpace: Boolean(adapter?.freeSpace),
      hostAdapter: 'built-in-windows-system-host',
      network: 'not-used'
    })
    return ok ? 0 : 1
  }

  if (opts.mode === 'list') {
    const inventory = await readJson(
      join(paths.recoveryRoot, RECOVERY_PACKAGES_DIR, 'inventory.json')
    )
    const state = await store.load()
    const targets = (inventory?.packages ?? []).map((pkg: Record<string, unknown>) => ({
      id: pkg.kind === 'officialBaseline' ? 'official' : 'previousFork',
      version: pkg.version,
      capturedAt: pkg.capturedAt,
      signature: pkg.signature,
      sha256: pkg.sha256,
      time: pkg.capturedAt
    }))
    print({
      targets,
      differences: state?.compatibility?.differences ?? [],
      state: state ? { step: state.step, result: state.result, refusal: state.refusal } : null
    })
    return 0
  }

  // Production loads the fixed built-in bridge; no injected fs, adapter path or system node.
  const adapter = await createDataAdapterRuntime({
    entryRoot: import.meta.dir,
    load: async () => import('./data-bridge.mjs')
  })
  if (!adapter.ok || adapter.productionReady !== true) {
    print({
      ok: false,
      code: 'adapter-missing',
      details: [adapter.reason ?? 'No packaged data adapter.']
    })
    return 1
  }

  if (opts.mode === 'preflight') {
    const gates = {
      registrations: await host.inspectRegistrations({ paths }),
      packages: await host.verifyPackages({ paths, targetId: opts.target ?? 'official' }),
      quiescence: await host.collectQuiescence({ paths }),
      firstLaunch: await host.verifyTargetFirstLaunch({
        paths,
        targetId: opts.target ?? 'official'
      }),
      space: await host.checkSpace({ paths })
    }
    const ok = Object.values(gates).every((gate) => gate.ok === true)
    print({
      ok,
      gates: Object.fromEntries(
        Object.entries(gates).map(([k, v]) => [k, { ok: v.ok, reason: v.reason ?? null }])
      )
    })
    return ok ? 0 : 1
  }

  if (opts.mode === 'ui') {
    const { runRecoveryUIHost } = await import('./recovery-ui-host.mjs')
    const result = await runRecoveryUIHost({ host, paths, adapter, store })
    print(result)
    return result.ok ? 0 : 1
  }

  const confirmation = opts.confirm ? await readJson(String(opts.confirm)) : null
  const result = await runRecoveryEntry({
    mode: String(opts.mode),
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
      confirmation: result.confirmation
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
      print({
        ok: false,
        code: 'incomplete-inventory',
        details: [error instanceof Error ? error.message : String(error)]
      })
      process.exitCode = 1
    })
}
