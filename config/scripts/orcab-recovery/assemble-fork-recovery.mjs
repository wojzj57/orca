#!/usr/bin/env node
// D1: single in-tree assembly entry for the Windows x64 Fork release.
// Builds the standalone recovery exe from source, stages the sole NSIS payload, then runs the
// actual release build script. No hand-placed .tmp file, no cross-worktree path, no bypass.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildRecoveryRuntime, sizeReport } from './build-recovery-runtime.mjs'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const {
  applyRecoveryNsisDefines,
  recoveryPreflightParameters,
  stageRecoveryPayload
} = require('./orcab-nsis-payload.cjs')
const {
  ORCAB_RECOVERY_EXE_NAME,
  ORCAB_RECOVERY_BUILD_OUTPUT,
  ORCAB_INSTALLER_PAYLOAD_DIR
} = require('./orcab-installer-contract.cjs')

const ROOT = resolve(import.meta.dirname, '../../..')
const NODE = process.execPath

function run(program, args, env) {
  const result = spawnSync(program, args, { cwd: ROOT, env, encoding: 'utf8', windowsHide: true })
  if (result.error || result.status !== 0) {
    throw new Error(
      `${program} ${args.join(' ')} failed: ${result.error?.message ?? result.stderr ?? result.status}\n${(result.stdout ?? '').slice(-4000)}`
    )
  }
  return result.stdout ?? ''
}

/** Parses the static NSIS listing (7z -tNSIS) without executing the installer. */
export function parseNsisListing(stdout) {
  const entries = new Map()
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const path = /^Path = (.+)$/.exec(line)
    if (path) {
      entries.set(path[1].trim(), { size: null, packed: null })
      continue
    }
    const size = /^Size = (\d+)$/.exec(line)
    const packed = /^Packed Size = (\d+)$/.exec(line)
    const last = [...entries.keys()].at(-1)
    if (last && size) {
      entries.get(last).size = Number(size[1])
    }
    if (last && packed) {
      entries.get(last).packed = Number(packed[1])
    }
  }
  return entries
}

/** A valid single-file NSIS installer statically embeds the app archive and the recovery exe. */
export function collectInstallerIntegrityProblems({
  installer,
  appArchive,
  listing = '',
  minInstallerBytes = 100 * 1024 * 1024
} = {}) {
  const problems = []
  if (!existsSync(installer)) {
    return { problems: ['The single-file NSIS installer is missing.'], entries: new Map() }
  }
  const bytes = statSync(installer)
  if (bytes.size < minInstallerBytes) {
    problems.push(
      `The installer is only ${bytes.size} bytes; it is a stub or stale output, not a single-file NSIS installer.`
    )
  }
  const entries = parseNsisListing(listing)
  const app = entries.get('$PLUGINSDIR\\app-64.7z')
  if ([...listing.matchAll(/^Path = .*app-64\.7z$/gim)].length !== 1) {
    problems.push('Expected one embedded x64 application archive.')
  }
  const recovery = [...listing.matchAll(/^Path = (.*orcab-recovery\.exe.*)$/gim)].map((m) =>
    m[1].trim()
  )
  if (!app || !app.size || app.size < minInstallerBytes) {
    problems.push('The installer does not embed the full x64 application archive.')
  }
  if (recovery.length !== 1 || !(entries.get(recovery[0])?.packed > 0)) {
    problems.push('The installer must embed exactly one recovery exe payload.')
  }
  if (appArchive && existsSync(appArchive) && app?.size !== statSync(appArchive).size) {
    problems.push('The embedded application archive differs in size from this build archive.')
  }
  return { problems, entries }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function runArchive(sevenZip, args) {
  const result = spawnSync(sevenZip, args, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 180000
  })
  if (result.error || result.signal || result.status !== 0 || typeof result.stdout !== 'string') {
    throw new Error(
      result.error?.message ||
        result.stderr ||
        `Archive command failed (${result.signal ?? result.status ?? 'no status'}).`
    )
  }
  if (args[0] === 'l') {
    const tail = args.includes('-tNSIS')
      ? /(?:^|\n)Offset = \d+\r?\n\r?\n$/
      : /(?:^|\n)Block = \d+\r?\n\r?\n$/
    if (!tail.test(result.stdout)) {
      throw new Error('Truncated 7-Zip technical listing.')
    }
  }
  return result.stdout
}

/** Static unpack of the embedded app archive: real ASAR header, outer 7z and unpacked paths. */
export function inspectPackagedAsar({
  root = ROOT,
  sevenZip = 'C:\\Program Files\\7-Zip\\7z.exe',
  installer = join(root, 'dist', 'orca-windows-setup.exe'),
  scratch = join(root, '.tmp', 'orcab-package-audit')
} = {}) {
  mkdirSync(scratch, { recursive: true })
  const work = mkdtempSync(join(scratch, 'check-'))
  const unpack = join(work, 'app')
  const unpackWith = (args) => runArchive(sevenZip, args)
  unpackWith([
    'e',
    '-tNSIS',
    '-y',
    `-o${work}`,
    installer,
    '-r',
    'app-64.7z',
    '*orcab-recovery.exe*'
  ])
  const archive = join(work, 'app-64.7z')
  const payload = readdirSync(work).filter((name) =>
    name.toLowerCase().includes('orcab-recovery.exe')
  )
  if (
    !existsSync(archive) ||
    payload.length !== 1 ||
    sha256(join(work, payload[0])) !== sha256(join(root, ORCAB_RECOVERY_BUILD_OUTPUT))
  ) {
    return { problems: ['Embedded archive or recovery executable failed verification.'] }
  }
  unpackWith([
    'x',
    '-y',
    `-o${unpack}`,
    archive,
    'resources\\app.asar',
    'Orca.exe',
    'resources\\orca-fork-identity.json',
    'resources\\app.asar.unpacked\\out\\package.json'
  ])
  const asarPath = join(unpack, 'resources', 'app.asar')
  for (const file of ['resources/app.asar', 'Orca.exe', 'resources/orca-fork-identity.json']) {
    if (sha256(join(unpack, file)) !== sha256(join(root, 'dist', 'win-unpacked', file))) {
      return { problems: [`Embedded application differs from this build: ${file}`] }
    }
  }
  const entries = readAsarEntries(asarPath)
  const cliProblems = collectCliMetadataProblems(
    entries,
    readFileSync(join(unpack, 'resources', 'app.asar.unpacked', 'out', 'package.json')),
    JSON.parse(asar.extractFile(asarPath, 'package.json').toString()).version
  )
  const archiveListing = unpackWith(['l', '-slt', archive])
  const archivePaths = [...archiveListing.matchAll(/^Path = (.+)$/gm)].map((match) =>
    match[1].trim()
  )
  const unpackedPaths = archivePaths.filter((path) => path.includes('app.asar.unpacked'))
  const problems = collectAsarPayloadProblems({
    asarEntries: entries,
    appArchiveEntries: archivePaths,
    unpackedEntries: unpackedPaths
  })
  return {
    problems: [...problems, ...cliProblems],
    entries,
    archive,
    archiveBytes: statSync(archive).size,
    recoverySha256: sha256(join(work, payload[0])),
    appAsarBytes: statSync(asarPath).size,
    appAsarSha256: sha256(asarPath),
    archivePaths: archivePaths.length,
    unpackedPaths: unpackedPaths.length
  }
}

export function collectCliMetadataProblems(entries, bytes, version) {
  const info = entries.get('out/package.json')
  if (
    !info?.unpacked ||
    info.size !== bytes.length ||
    info.sha256 !== createHash('sha256').update(bytes).digest('hex')
  ) {
    return ['The embedded CLI package metadata differs from its ASAR header.']
  }
  const pkg = JSON.parse(bytes.toString())
  return pkg.type === 'commonjs' && typeof version === 'string' && pkg.version === version
    ? []
    : ['The CLI version or CommonJS boundary differs from the application.']
}

/** ASAR header entries with their byte sizes, unpacked flag and actual content hash. */
export function readAsarEntries(asarPath) {
  const entries = new Map()
  const walk = (node, prefix) => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const path = prefix ? `${prefix}/${name}` : name
      if (child.files) {
        walk(child, path)
      } else {
        entries.set(path, {
          size: child.size ?? 0,
          unpacked: child.unpacked === true,
          sha256: child.integrity?.hash ?? null
        })
      }
    }
  }
  walk(asar.getRawHeader(asarPath).header, '')
  return entries
}

/** The embedded app archive, app.asar and app.asar.unpacked must carry no second recovery exe. */
export function collectAsarPayloadProblems({
  asarEntries,
  appArchiveEntries = [],
  unpackedEntries = [],
  minAppAsarBytes = 10 * 1024 * 1024
} = {}) {
  const problems = []
  if (!(asarEntries instanceof Map) || asarEntries.size === 0) {
    return ['app.asar has no readable file entries.']
  }
  const appAsarBytes = [...asarEntries.values()].reduce((sum, entry) => sum + entry.size, 0)
  if (appAsarBytes < minAppAsarBytes) {
    problems.push(`app.asar holds only ${appAsarBytes} bytes of entries; the main app is missing.`)
  }
  const isRecoveryPayload = (path) =>
    /orcab-recovery\.exe|resources\/build\/orcab-recovery/i.test(path)
  for (const [path, entry] of asarEntries) {
    if (isRecoveryPayload(path) || entry.size > 100 * 1024 * 1024) {
      problems.push(`app.asar contains a build/recovery payload: ${path} (${entry.size} bytes).`)
    }
  }
  for (const path of appArchiveEntries) {
    if (isRecoveryPayload(path)) {
      problems.push(`Application archive carries a second recovery payload: ${path}.`)
    }
  }
  for (const path of unpackedEntries) {
    if (isRecoveryPayload(path)) {
      problems.push(`app.asar.unpacked carries a second recovery payload: ${path}.`)
    }
  }
  const exe = appArchiveEntries.filter((path) => path === 'Orca.exe')
  if (exe.length !== 1) {
    problems.push(`Application archive must contain exactly one Orca.exe (found ${exe.length}).`)
  }
  const identity = [...appArchiveEntries].filter(
    (path) => basename(path) === 'orca-fork-identity.json'
  )
  if (identity.length === 0) {
    problems.push('Application archive lost the fork identity marker.')
  }
  return problems
}

/** Verifies the staged payload is the exact compiled exe and that NSIS defines accept it. */
export function collectAssemblyProblems({ root = ROOT } = {}) {
  const problems = []
  const exe = join(root, ORCAB_RECOVERY_BUILD_OUTPUT)
  const staged = join(root, ORCAB_INSTALLER_PAYLOAD_DIR, ORCAB_RECOVERY_EXE_NAME)
  if (!existsSync(staged)) {
    problems.push('The staged NSIS recovery payload is missing.')
  }
  if (!existsSync(exe) && !existsSync(staged)) {
    problems.push('Neither the compiled nor the staged recovery exe exists.')
  }
  const defines = {}
  const applied = applyRecoveryNsisDefines([defines, {}], { root, forkRelease: true })
  if (!applied.ok) {
    problems.push(...applied.problems)
  }
  if (defines.ORCAB_RECOVERY_PAYLOAD !== staged) {
    problems.push('The NSIS payload define is not the single absolute staged payload.')
  }
  if (defines.ORCAB_INSTALLER_BRANDING !== '1') {
    problems.push('The fork NSIS build does not declare ORCAB_INSTALLER_BRANDING.')
  }
  const parameters = recoveryPreflightParameters(defines.ORCAB_PREFLIGHT_OPERATION)
  if (
    !parameters.ok ||
    defines.ORCAB_PREFLIGHT_TARGET !== parameters.targetId ||
    defines.ORCAB_PREFLIGHT_TARGET !== 'auto'
  ) {
    problems.push('The NSIS preflight operation and host target are not consistently bound.')
  }
  return problems
}

/** Builds and stages the sole recovery payload once; the formal build entry calls this. */
export function assembleRecoveryPayload({
  root = ROOT,
  build = buildRecoveryRuntime,
  stage = stageRecoveryPayload
} = {}) {
  const built = build()
  if (!built.ok) {
    return { ok: false, problems: built.problems }
  }
  const staged = stage({ root })
  if (!staged.ok) {
    return { ok: false, problems: staged.problems }
  }
  if (staged.bytes !== built.bytes || sha256(staged.path) !== sha256(built.out)) {
    return { ok: false, problems: ['The staged payload differs from the compiled exe.'] }
  }
  const problems = collectAssemblyProblems({ root })
  if (problems.length > 0) {
    return { ok: false, problems }
  }
  return { ok: true, bytes: built.bytes }
}

/** Static integrity verdict for the already-built installer; evidence is written only after this passes. */
export function verifyAssembledInstaller({ root = ROOT }) {
  const installer = join(root, 'dist', 'orca-windows-setup.exe')
  const listing = runArchive('C:\\Program Files\\7-Zip\\7z.exe', ['l', '-tNSIS', '-slt', installer])
  const integrity = collectInstallerIntegrityProblems({
    installer,
    listing
  })
  if (integrity.problems.length > 0) {
    return { ok: false, problems: integrity.problems }
  }
  const asarEvidence = inspectPackagedAsar({
    root,
    sevenZip: 'C:\\Program Files\\7-Zip\\7z.exe'
  })
  if (asarEvidence.problems.length > 0) {
    return { ok: false, problems: asarEvidence.problems }
  }
  if (asarEvidence.archiveBytes !== integrity.entries.get('$PLUGINSDIR\\app-64.7z').size) {
    return { ok: false, problems: ['NSIS listing differs from the extracted x64 application.'] }
  }
  return {
    ok: true,
    asarEvidence,
    installer,
    installerBytes: statSync(installer).size,
    installerSha256: sha256(installer)
  }
}

export function assembleForkRecovery({
  root = ROOT,
  tag = process.env.PACKAGE_TAG,
  expectedCommit = process.env.EXPECTED_COMMIT,
  env = process.env,
  runner = run
} = {}) {
  if (!tag || !expectedCommit) {
    return { ok: false, problems: ['PACKAGE_TAG and EXPECTED_COMMIT are required.'] }
  }
  const releaseEnv = {
    ...env,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_FORK_RELEASE: '1',
    ORCA_PNPM_GLOBAL_VIRTUAL_STORE: '0',
    PACKAGE_TAG: tag,
    EXPECTED_COMMIT: expectedCommit,
    NODE_PATH: join(root, 'node_modules'),
    ...(env.PACKAGE_TAG ? {} : { PACKAGE_TAG: tag }),
    ...(env.EXPECTED_COMMIT ? {} : { EXPECTED_COMMIT: expectedCommit })
  }
  runner(
    NODE,
    ['config/scripts/fork-release/build-fork-windows-x64.mjs', tag, expectedCommit],
    releaseEnv
  )
  const verdict = verifyAssembledInstaller({ root, tag })
  if (!verdict.ok) {
    return { ok: false, problems: verdict.problems }
  }
  const payload = statSync(join(root, ORCAB_RECOVERY_BUILD_OUTPUT))
  return {
    asarEvidence: verdict.asarEvidence,
    ok: true,
    standaloneExeBytes: payload.size,
    stagedPayloadBytes: payload.size,
    installerBytes: verdict.installerBytes,
    installerSha256: verdict.installerSha256,
    ...sizeReport({ bytes: payload.size })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = assembleForkRecovery()
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) {
    process.exitCode = 1
  }
}
