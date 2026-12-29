import { createHash, randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  classifyRegistration,
  collectRegistrationProblems,
  FORK_APP_ID,
  isPathInside,
  OFFICIAL_APP_ID,
  OFFICIAL_DISPLAY_NAME,
  sameInstallLocation
} from './windows-install-registry.mjs'
import scenarios from './recovery-scenarios.cjs'

const { collectScenarioProblems, resolveRecoveryOperation, selectInstallOperation } = scenarios
export const GUARD_FILE_NAME = 'registration-guard.json'
export const SWITCH_GUARD_FILE = 'switch-guard.json'
const MAX_AGE = 30 * 60 * 1000

export function evidenceDigest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function readEvidence(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

export function writeNewEvidence(file, value, { overwrite = false } = {}) {
  mkdirSync(dirname(file), { recursive: true })
  const staged = `${file}.${randomUUID()}.staged`
  writeFileSync(staged, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true })
  try {
    if (overwrite) {
      renameSync(staged, file)
    } else {
      linkSync(staged, file)
    }
    return { ok: true }
  } catch (error) {
    if (error.code === 'EEXIST') {
      return { ok: false, reason: 'Unfinished recovery operation.' }
    }
    throw error
  } finally {
    rmSync(staged, { force: true })
  }
}

export function resolveInstallScenario({
  operation,
  targetId,
  registrations,
  installDir,
  runningIdentity
}) {
  if (
    !Array.isArray(registrations) ||
    registrations.length !== 4 ||
    registrations.some((r) => !r)
  ) {
    return { ok: false, problems: ['Incomplete installation registration inventory.'] }
  }
  const current = (appId) =>
    registrations.find((r) => r.hive === 'HKCU' && r.appId === appId && r.status === 'present')
  const fork = current(FORK_APP_ID)
  const official = current(OFFICIAL_APP_ID)
  const legacy = fork?.displayName === OFFICIAL_DISPLAY_NAME && fork.lane === 'a'
  let companion
  if (fork && official && sameInstallLocation(fork.installLocation, installDir)) {
    const other = official.installLocation
    // Validate both owners independently. The guard still binds all four original records.
    const without = (owner) =>
      registrations.map((r) =>
        r === owner ? classifyRegistration({ hive: r.hive, appId: r.appId }) : r
      )
    if (
      sameInstallLocation(other, installDir) ||
      isPathInside(other, installDir) ||
      isPathInside(installDir, other) ||
      collectRegistrationProblems({ registrations: without(fork), installDir: other }).length
    ) {
      return { ok: false, problems: ['The official installation cannot be safely isolated.'] }
    }
    companion = official
    registrations = without(official)
  }
  const selected = selectInstallOperation(registrations)
  const scenario = resolveRecoveryOperation({ operation: operation ?? selected, targetId })
  if (!scenario.ok || scenario.operation !== selected) {
    return { ok: false, problems: ['Install operation conflicts with the registered owner.'] }
  }
  const problems = [
    ...collectRegistrationProblems({
      registrations,
      forkDisplay: legacy ? OFFICIAL_DISPLAY_NAME : undefined,
      installDir: scenario.destructive ? installDir : undefined,
      runningIdentity
    }),
    ...collectScenarioProblems({ operation: selected, targetId, registrations })
  ]
  if (registrations.some((r) => r.status === 'present' && r.hive !== 'HKCU')) {
    problems.push('A machine installation cannot be replaced by a per-user installer.')
  }
  return problems.length ? { ok: false, problems } : { ...scenario, legacy, companion }
}

function consume(file, expected) {
  const guard = readEvidence(file)
  const age = Date.now() - Date.parse(guard?.checkedAt)
  if (
    !guard ||
    guard.version !== 1 ||
    guard.consumed ||
    !Number.isFinite(age) ||
    age < 0 ||
    age > MAX_AGE ||
    Object.entries(expected).some(([key, value]) => !value || guard[key] !== value)
  ) {
    return { ok: false, reason: 'Missing, stale, consumed or mismatched recovery authorization.' }
  }
  // An exclusive claim prevents a second process from passing the same guard check.
  const claim = `${file}.claimed`
  const claimed = writeNewEvidence(claim, { id: guard.id })
  if (!claimed.ok) {
    return claimed
  }
  if (readEvidence(file)?.id !== guard.id) {
    return { ok: false, reason: 'Recovery authorization changed.' }
  }
  writeNewEvidence(file, { ...guard, consumed: true }, { overwrite: true })
  return { ok: true, guard }
}

export function clearGuard(file, id) {
  if (!id || readEvidence(file)?.id !== id) {
    return
  }
  rmSync(file, { force: true })
  const claim = `${file}.claimed`
  if (readEvidence(claim)?.id === id) {
    rmSync(claim, { force: true })
  }
}

export function publishRegistrationGuard(root, binding) {
  const guard = { version: 1, id: randomUUID(), checkedAt: new Date().toISOString(), ...binding }
  return writeNewEvidence(join(root, GUARD_FILE_NAME), guard)
}

export function consumeRegistrationGuard({
  root,
  installDir,
  registrations,
  session,
  version,
  installer
}) {
  const file = join(root, GUARD_FILE_NAME)
  const guard = readEvidence(file)
  if (!sameInstallLocation(guard?.installDir, installDir)) {
    return { ok: false, reason: 'Final directory changed.' }
  }
  return consume(file, {
    registrationDigest: evidenceDigest(registrations),
    session,
    installer,
    installVersion: version
  })
}

function switchBinding({ operationId, suspensionToken, recoveryPointId, target, source }) {
  return {
    operationId,
    suspensionToken,
    recoveryPointId,
    targetId: target.id,
    targetVersion: target.version,
    digest: target.sha256,
    sourceDigest: evidenceDigest(source)
  }
}

export function bindSwitchGuard(input) {
  const file = join(input.paths.recoveryRoot, SWITCH_GUARD_FILE)
  const guard = {
    version: 1,
    id: randomUUID(),
    checkedAt: new Date().toISOString(),
    ...switchBinding(input)
  }
  const result = writeNewEvidence(file, guard)
  return { ...result, guard, file }
}

export function consumeSwitchGuard(input) {
  return consume(join(input.paths.recoveryRoot, SWITCH_GUARD_FILE), switchBinding(input))
}
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Bot mail and connectors have no OS-level handle; their stop state must be an explicit record. */
export async function botAndConnectorEvidence(roots, { readJsonImpl = readEvidence } = {}) {
  for (const root of roots) {
    const record = await readJsonImpl(join(root, 'orcab-quiescence.json'))
    if (
      isRecord(record) &&
      record.ok === true &&
      record.botsAndConnectorsStopped === true &&
      typeof record.checkedAt === 'string'
    ) {
      return { ok: true, evidence: { ok: true, checkedAt: record.checkedAt } }
    }
  }
  return { ok: false, reason: 'No verified bot/connector quiescence record.' }
}

function receipt(root) {
  return join(root, 'packages', 'official-pair.json')
}

function pairing(pkg) {
  return evidenceDigest({
    version: pkg.installedVersion,
    digest: pkg.sha256,
    manifest: pkg.manifestSha512,
    protocol: pkg.manifestDaemonProtocolVersion,
    point: pkg.point
  })
}

export function preserveOfficialPair(root, pkg, sourceVersion) {
  if (
    pkg?.kind !== 'officialBaseline' ||
    !pkg.verified ||
    pkg.installedVersion !== sourceVersion ||
    pkg.version !== sourceVersion ||
    !pkg.point?.verified ||
    !pkg.point.facts
  ) {
    return false
  }
  const file = receipt(root)
  const digest = pairing(pkg)
  if (!readEvidence(file)) {
    writeNewEvidence(file, { digest })
  }
  return readEvidence(file)?.digest === digest
}

export function matchesOfficialPair(root, pkg) {
  return (
    pkg.installedVersion === pkg.version && readEvidence(receipt(root))?.digest === pairing(pkg)
  )
}
