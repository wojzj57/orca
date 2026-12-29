#!/usr/bin/env node
// Builds the standalone Orcab recovery executable from the repo's pinned Bun (no new dependency).
// No system installs, no cross-worktree path in the emitted program, no network access.

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')
const BUILD = join(ROOT, '.tmp', 'orcab-recovery-runtime')
const SOURCE_MODULES = [
  'offline-package.mjs',
  'windows-install-registry.mjs',
  'windows-system-host.mjs',
  'windows-installer-context.mjs',
  'recovery-engine.mjs',
  'recovery-contract.mjs',
  'recovery-transaction.mjs',
  'recovery-continuation.mjs',
  'recovery-transaction-results.mjs',
  'recovery-switch-gate.mjs',
  'recovery-entry.mjs',
  'recovery-evidence.mjs',
  'recovery-packages.mjs',
  'install-preflight.mjs',
  'manual-install-backup.mjs',
  'install-cancellation.mjs',
  'recovery-scenarios.cjs',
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
const DATA_SOURCE = join(ROOT, 'src/main/orcab-recovery/data')
function pinnedBun() {
  const require = createRequire(import.meta.url)
  const manifest = require.resolve('bun/package.json')
  return require.resolve('@oven/bun-windows-x64/bin/bun.exe', { paths: [dirname(manifest)] })
}

export function collectBuildProblems({
  dataSource = DATA_SOURCE,
  bun = pinnedBun(),
  root = ROOT
} = {}) {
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

export function buildRecoveryRuntime({
  root = ROOT,
  dataSource = DATA_SOURCE,
  bun = pinnedBun(),
  out = join(BUILD, 'orcab-recovery.exe'),
  runner = (command, args) => spawnSync(command, args, { encoding: 'utf8', windowsHide: true })
} = {}) {
  const problems = collectBuildProblems({ dataSource, bun, root })
  if (problems.length > 0) {
    return { ok: false, problems }
  }
  mkdirSync(dirname(out), { recursive: true })
  const entry = join(root, 'config/scripts/orcab-recovery/orcab-recovery-entry.ts')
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
