// Checks a node script in a checkout with no installed dependencies: pre-install steps must resolve.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const MODULE_SPECIFIER =
  /(?:import\s+(?:[^'"\n]*?\s+from\s+)?|import\(|require\(|require\.resolve\()['"]([^'"]+)['"]/g

export function bareModuleSpecifiers(source) {
  return [...source.matchAll(MODULE_SPECIFIER)]
    .map((match) => match[1])
    .filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('node:'))
}

/** The runner starts with a bare checkout, so only built-ins and relative imports can precede pnpm install. */
export function collectBootstrapModuleProblems({
  root,
  scripts = ['config/scripts/fork-release/prepare-windows-build-env.mjs'],
  spawn = spawnSync
} = {}) {
  const problems = []
  const scanRoot = resolve(root)
  for (const script of scripts) {
    const path = join(scanRoot, script)
    if (!existsSync(path)) {
      problems.push(`${script}: missing bootstrap script.`)
      continue
    }
    const bare = bareModuleSpecifiers(readFileSync(path, 'utf8'))
    if (bare.length) {
      problems.push(`${script}: unresolved before install: ${bare.join(', ')}.`)
    }
  }
  const result = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      PROBE_SOURCE.replaceAll('__ROOT__', JSON.stringify(scanRoot))
        .replaceAll('__SCRIPTS__', JSON.stringify(scripts))
        .replaceAll('__CHILD__', JSON.stringify(CHILD_SOURCE))
    ],
    {
      cwd: scanRoot,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' },
      maxBuffer: 16 * 1024 * 1024
    }
  )
  if (result.error) {
    problems.push(`isolated checkout probe could not start: ${result.error.message}`)
  } else if (result.status !== 0) {
    problems.push(
      `isolated checkout probe failed: ${result.stderr?.trim().split('\n').at(-1) ?? result.status}`
    )
  }
  return { problems }
}

const PROBE_SOURCE = `
const { spawnSync } = await import('node:child_process');
const { createHash } = await import('node:crypto');
const { readFileSync, mkdtempSync, cpSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const root = __ROOT__;
const scripts = __SCRIPTS__;
const scratch = mkdtempSync(join(tmpdir(), 'orca-fork-bootstrap-'));
try {
  cpSync(join(root, '.github/workflows'), join(scratch, '.github/workflows'), { recursive: true });
  cpSync(join(root, 'config/scripts/fork-release'), join(scratch, 'config/scripts/fork-release'), { recursive: true });
  cpSync(join(root, 'package.json'), join(scratch, 'package.json'));
  const report = join(tmpdir(), 'orca-fork-bootstrap-report-' + process.pid + '.json');
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', __CHILD__], {
    cwd: scratch,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      ORCA_FORK_BOOTSTRAP_REQUEST: JSON.stringify(scripts.map((script) => ({ script, report }))),
      ORCA_FORK_BOOTSTRAP_SCRATCH: scratch,
      ORCA_FORK_BOOTSTRAP_REPORT: report,
      NODE_PATH: undefined,
      ORCA_BACKGROUND_LAUNCH: '1'
    },
    maxBuffer: 16 * 1024 * 1024
  });
  if (child.error) throw child.error;
  const rows = JSON.parse(readFileSync(report, 'utf8'));
  const statuses = rows.map((row) => row.status);
  if (child.status !== 0 || rows.length !== scripts.length || statuses.some((status) => status !== 0)) {
    throw new Error('bootstrap probe failed: ' + JSON.stringify({ status: child.status, rows, stderr: child.stderr?.slice(0, 500) }));
  }
  const hash = createHash('sha256');
  for (const script of scripts) hash.update(script).update(readFileSync(join(root, script)));
  console.log(JSON.stringify({ checkout: scratch, scripts, rows, digest: hash.digest('hex') }));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
`

const CHILD_SOURCE = `
const { readFileSync, writeFileSync, rmSync } = await import('node:fs');
const { resolve } = await import('node:path');
const { pathToFileURL } = await import('node:url');
const request = JSON.parse(process.env.ORCA_FORK_BOOTSTRAP_REQUEST);
const report = process.env.ORCA_FORK_BOOTSTRAP_REPORT;
// A parent node_modules or NODE_PATH must not satisfy the probe.
rmSync(process.env.ORCA_FORK_BOOTSTRAP_SCRATCH + '/node_modules', { recursive: true, force: true });
const rows = [];
for (const { script } of request) {
  let status = 0, error = '';
  try { await import(pathToFileURL(resolve(script)).href + '?bootstrap-probe=1'); }
  catch (e) { status = 1; error = e.code + ': ' + e.message.split('\\n')[0]; }
  rows.push({ script, status, error });
}
writeFileSync(report, JSON.stringify(rows));
process.exitCode = rows.some((row) => row.status !== 0) ? 1 : 0;
`
