#!/usr/bin/env node
// Builds the standalone Orcab recovery executable from the repo's pinned Bun (no new dependency).
// The data group's handed-off sources are copied read-only into a private .tmp build directory.
// No system installs, no cross-worktree path in the emitted program, no network access.

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')
const BUILD = join(ROOT, '.tmp', 'orcab-recovery-runtime')
const STAGE = join(BUILD, 'stage')
const SOURCE_MODULES = [
  'offline-package.mjs',
  'windows-install-registry.mjs',
  'windows-system-host.mjs',
  'recovery-engine.mjs',
  'recovery-transaction.mjs',
  'recovery-transaction-results.mjs',
  'recovery-switch-gate.mjs',
  'recovery-entry.mjs',
  'data-adapter-runtime.mjs',
  'data-bridge.mjs',
  'orcab-recovery-entry.ts',
  'recovery-ui-host.mjs',
  'ui/index.ts',
  'ui/types.ts',
  'ui/view-model.ts',
  'ui/windows-dialog.ts',
  'ui/confirmation-gate.ts',
  'ui/dialog-authorization.ts',
  'ui/ui-state.ts'
]
const DATA_SOURCE =
  process.env.ORCAB_DATA_SOURCE?.trim() ?? join(ROOT, 'src/main/orcab-recovery/data')
const BUN = resolve(ROOT, 'node_modules/bun/bin/bun.exe')
const PINNED_BUN = (() => {
  const require = createRequire(import.meta.url)
  const manifest = require.resolve('bun/package.json')
  return require.resolve('@oven/bun-windows-x64/bin/bun.exe', { paths: [dirname(manifest)] })
})()

export function collectBuildProblems({ dataSource = DATA_SOURCE, bun = BUN, root = ROOT } = {}) {
  const problems = []
  if (!dataSource) {
    problems.push('The in-tree data adapter directory must be present.')
  } else if (!statSync(dataSource, { throwIfNoEntry: false })?.isDirectory()) {
    problems.push('The in-tree data adapter source must be a directory.')
  }
  if (!statSync(bun, { throwIfNoEntry: false })?.isFile()) {
    problems.push('The lockfile-pinned Bun binary is unavailable; run a workspace install.')
  }
  for (const name of SOURCE_MODULES) {
    if (
      !statSync(join(root, 'config/scripts/orcab-recovery', name), {
        throwIfNoEntry: false
      })?.isFile()
    ) {
      problems.push(`Missing recovery module ${name}.`)
    }
  }
  return problems
}

function stageFiles(root, stage, dataSource) {
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  for (const name of SOURCE_MODULES) {
    const dest = join(stage, name)
    mkdirSync(join(dest, '..'), { recursive: true })
    cpSync(join(root, 'config/scripts/orcab-recovery', name), dest)
  }
  const dataDir = join(stage, 'data')
  mkdirSync(dataDir, { recursive: true })
  for (const name of readdirSync(dataSource)) {
    if (!name.endsWith('.ts') || name.includes('.test.') || name.includes('test-fixture')) {
      continue
    }
    cpSync(join(dataSource, name), join(dataDir, name))
  }
  // The data adapter imports repo-local persistence/shared modules; stage that closure too.
  const deps = join(stage, 'deps')
  for (const dir of ['src/shared', 'src/main', 'src/types']) {
    cpSync(join(root, dir), join(deps, dir), { recursive: true })
  }
  cpSync(dataDir, join(deps, 'src/main/orcab-recovery/data'), { recursive: true })
  // Point the staged adapter copy at its own staged dependency closure.
  const bridge = join(stage, 'data-bridge.mjs')
  writeFileSync(
    bridge,
    readFileSync(bridge, 'utf8').replace(
      "'./data/index.mjs'",
      "'./deps/src/main/orcab-recovery/data/index.ts'"
    )
  )
  return dataDir
}

export function buildRecoveryRuntime({
  root = ROOT,
  stage = STAGE,
  dataSource = DATA_SOURCE,
  bun = BUN,
  out = join(BUILD, 'orcab-recovery.exe'),
  runner = (command, args) => spawnSync(command, args, { encoding: 'utf8', windowsHide: true })
} = {}) {
  const problems = collectBuildProblems({ dataSource, bun, root })
  if (problems.length > 0) {
    return { ok: false, problems }
  }
  // --ignore-scripts leaves a small shim at node_modules/bun/bin/bun.exe; restore the pinned binary.
  if (statSync(bun).size < 1_000_000 && statSync(PINNED_BUN).size > 1_000_000) {
    cpSync(PINNED_BUN, bun)
  }
  stageFiles(root, stage, dataSource)
  const entry = join(stage, 'orcab-recovery-entry.ts')
  const result = runner(bun, ['build', entry, '--compile', '--minify', '--outfile', out])
  if (result.error || result.status !== 0) {
    return {
      ok: false,
      problems: [`Bun compile failed: ${result.error?.message ?? result.stderr ?? result.status}`]
    }
  }
  const bytes = statSync(out).size
  return { ok: true, out, bytes, entry, problems: [] }
}

export function sizeReport({
  bytes,
  compressedBytes = null,
  packageBytes = null,
  backupBytes = null
}) {
  return {
    standaloneExeBytes: bytes,
    standaloneExeMiB: Number((bytes / (1024 * 1024)).toFixed(1)),
    compressedInstallerDeltaBytes: compressedBytes,
    compressedInstallerDeltaNote:
      compressedBytes === null
        ? 'estimated: NSIS 7z/LZMA was not run; no measured installer delta'
        : 'measured',
    residentDiskBytes: bytes + (packageBytes ?? 0),
    upgradePeakBytes: bytes * 2 + (packageBytes ?? 0),
    backupBytes,
    backupNote: 'backup space is separate from the standalone program and installer delta'
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const built = buildRecoveryRuntime()
  if (!built.ok) {
    console.error(JSON.stringify({ ok: false, problems: built.problems }, null, 2))
    process.exitCode = 1
  } else {
    console.log(
      JSON.stringify({ ok: true, ...sizeReport({ bytes: built.bytes }), out: built.out }, null, 2)
    )
  }
}
