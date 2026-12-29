import { commitHistory } from './recovery-history.mjs'
import {
  canonicalDirectory,
  hasInstallSpace,
  installationBytes,
  matchesManualInstall,
  preserveManualInstall
} from './manual-install-backup.mjs'
import { cancelInstall, cancelledFreshBuild } from './install-cancellation.mjs'
import { randomUUID } from 'node:crypto'
import { mkdir, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { resolveRecoveryPaths } from './recovery-engine.mjs'
import {
  isDedicatedInstallLocation,
  resolveReplacementSource,
  sameInstallLocation
} from './windows-install-registry.mjs'
import {
  preserveOfficialPair,
  clearGuard,
  consumeRegistrationGuard,
  evidenceDigest,
  GUARD_FILE_NAME,
  publishRegistrationGuard,
  readEvidence,
  resolveInstallScenario,
  SWITCH_GUARD_FILE,
  writeNewEvidence
} from './recovery-evidence.mjs'

const fail = (reason) => ({ ok: false, code: 'registration-unsafe', details: [reason] })

export async function installerCommand(context) {
  const { opts, paths } = context
  const file = join(paths.recoveryRoot, GUARD_FILE_NAME)
  if (opts.mode === 'preflight' && readEvidence(file)) {
    const cancelled = await cancelInstall({ ...context, abandoned: true })
    if (!cancelled.ok) {
      return cancelled
    }
  }
  let result
  try {
    result = await executeInstallerCommand(context)
    return result
  } finally {
    if (
      !result?.ok &&
      ['preflight', 'verify-install-dir'].includes(opts.mode) &&
      readEvidence(file)
    ) {
      await cancelInstall(context)
    }
  }
}

async function executeInstallerCommand({ opts, paths, host, adapter }) {
  const root = paths.recoveryRoot
  const installDir = opts['install-dir']
  const { installer, session, version } = opts
  if (
    !isDedicatedInstallLocation(installDir) ||
    !isDedicatedInstallLocation(session) ||
    !isDedicatedInstallLocation(installer) ||
    !/^\d+\.\d+\.\d+-[ab][1-9]\d*$/.test(version) ||
    !resolveRecoveryPaths({ ...paths, installDir }).ok
  ) {
    return fail('Missing or unsafe installer binding.')
  }
  const file = join(root, GUARD_FILE_NAME)
  const guard = readEvidence(file)
  const registration = await host.inspectRegistrations()
  if (!registration.ok || registration.runningIdentity?.installMode !== 'current') {
    return fail(registration.reason ?? 'The installer only supports a verified per-user scope.')
  }
  const source = resolveReplacementSource(registration.registrations, installDir)
  const local = { ...paths, installDir }
  const request = { root, file, installDir, installer, session, version }
  const command = { opts, host, adapter, local }
  const scenario = resolveInstallScenario({
    ...registration,
    installDir,
    operation: opts.mode === 'complete-install' ? 'upgradeFork' : opts.operation,
    targetId: opts.target
  })
  if (!scenario.ok) {
    return fail(scenario.problems.join(' '))
  }
  if (scenario.companion) {
    const other = scenario.companion.installLocation
    if (
      !resolveRecoveryPaths({ ...paths, installDir: other }).ok ||
      !(await canonicalDirectory(other)) ||
      !(await canonicalDirectory(installDir))
    ) {
      return fail('Cannot isolate the official and fork installations.')
    }
    registration.installDir = source.installLocation
  }
  if (opts.mode === 'complete-install') {
    return completeInstall(command, request, guard, scenario, source)
  }
  const directory = await host.checkDirectory({ registration, installDir, scenario })
  if (!directory.ok) {
    return fail(directory.reason)
  }
  if (scenario.companion || source?.lane === 'a') {
    const identity = await host.store.verifyInstalled({
      installDir,
      version: source.displayVersion,
      kind: 'verifiedFork',
      legacy: scenario.legacy
    })
    if (!identity.ok) {
      return fail(identity.reason)
    }
  }
  if (opts.mode === 'verify-install-dir') {
    return verifyInstallDirectory(command, request, guard, registration, source, scenario)
  }
  if (guard || opts.mode !== 'preflight') {
    return fail('Another installer owns recovery.')
  }
  const info = await lstat(root).catch((error) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
  })
  if (info && (!info.isDirectory() || info.isSymbolicLink())) {
    return fail('Unsafe recovery root.')
  }
  return prepareInstall(command, request, registration, source, scenario)
}

async function completeInstall({ host, adapter, local }, request, guard, scenario, source) {
  const { file, installDir, installer, session, version } = request
  if (
    !guard?.consumed ||
    guard.session !== session ||
    guard.installer !== installer ||
    guard.installVersion !== version ||
    !sameInstallLocation(guard.installDir, installDir) ||
    !source ||
    source.displayVersion !== version ||
    scenario.legacy ||
    guard.companionDigest !== (scenario.companion && evidenceDigest(scenario.companion))
  ) {
    return fail('Installed owner or session changed.')
  }
  const installed = await host.store.verifyInstalled({
    installDir,
    version,
    kind: 'verifiedFork'
  })
  if (!installed.ok) {
    return fail(installed.reason)
  }
  if (!guard.rollback) {
    const quiet = await host.collectQuiescence({ paths: local })
    if (!quiet.ok || quiet.inventoryHash !== guard.inventoryHash) {
      return fail('State changed during install.')
    }
    const authorized = await adapter.verifyRecoveryWrite({
      paths: local,
      ...guard.binding,
      intentDigest: evidenceDigest(guard.intent)
    })
    const completed = authorized.ok
      ? null
      : await adapter.verifyCompletedReceipt({
          paths: local,
          ...guard.binding,
          intentDigest: evidenceDigest(guard.intent)
        })
    if ((!authorized.ok && !completed?.ok) || !guard.intent?.expectation) {
      return fail('Missing or altered install plan.')
    }
    const check = await adapter.verifyAfterRestart({
      ...guard.intent,
      paths: local,
      recoveryPointId: guard.point.id,
      manifestPath: guard.point.manifestPath,
      businessChecks: [
        { name: 'installed-version', passed: source.displayVersion === version },
        { name: 'unchanged-inventory', passed: quiet.inventoryHash === guard.inventoryHash }
      ]
    })
    if (
      !check.ok ||
      check.checks?.filter((row) => row.name === 'live-business-state' && row.passed === true)
        .length !== 1
    ) {
      return fail(check.detail)
    }
    const captured = await host.store.captureCurrent(installer, version)
    if (!captured.ok || captured.current.sha256 !== guard.intent.incoming.sha256) {
      return fail(captured.reason ?? 'The installed media changed.')
    }
    const checkWriters = async () => (await host.checkWriters(local)).ok === true
    const issued = completed?.ok
      ? completed
      : await adapter.issueVerifiedRelease({
          ...local,
          ...guard.binding,
          checkWriters,
          businessChecksPassed: true
        })
    if (!issued.ok) {
      return fail(issued.detail)
    }
    const verified = await adapter.verifyIssuedRelease({
      ...local,
      ...guard.binding,
      checkWriters,
      intentDigest: evidenceDigest(guard.intent)
    })
    if (!verified.ok) {
      return fail(verified.detail)
    }
    host.store.save(guard.intent.packages, captured.current)
  }
  clearGuard(file, guard.id)
  return { ok: true }
}

async function verifyInstallDirectory(command, request, guard, registration, source, scenario) {
  const { host, adapter, local, opts } = command
  const { root, installDir, installer, session, version } = request
  if (
    !guard ||
    guard.cancelRequested ||
    (guard.rollback && scenario.companion) ||
    (!guard.rollback &&
      (guard.phase !== 'ready' ||
        (guard.ownerPid && guard.ownerPid !== Number(opts['installer-pid'])))) ||
    guard.operation !== scenario.operation
  ) {
    return fail('Missing installer operation.')
  }
  const quiet = await host.collectQuiescence({ paths: local })
  if (!quiet.ok || quiet.inventoryHash !== guard.inventoryHash) {
    return fail('Writer or replay evidence changed.')
  }
  if (!guard.rollback) {
    const copy = await adapter.inspectCopy({ paths: local, recoveryPoint: guard.point })
    if (!copy.ok) {
      return fail(copy.detail)
    }
    const incoming = await host.store.captureCurrent(installer, version)
    if (!incoming.ok || incoming.current.sha256 !== guard.intent.incoming.sha256) {
      return fail('Incoming installer changed.')
    }
    if (scenario.destructive) {
      const packages = await host.store.verifySet(guard.intent.packages)
      if (!packages.ok || evidenceDigest(packages.packages) !== guard.packagesDigest) {
        return fail('Rollback material changed.')
      }
      if (!packages.packages.length) {
        const prior = await host.store.prepare({ scenario, source, installer, version })
        if (
          !prior.manualBackup ||
          prior.inventoryDigest !== guard.intent.inventoryDigest ||
          !(await matchesManualInstall(root, source, guard.point, guard.intent.manualBackup))
        ) {
          return fail('The manual installation or its backup changed.')
        }
      }
    }
  }
  if (guard.intent?.manualBackup || scenario.companion) {
    if (!guard.intent?.manualBackup) {
      await installationBytes(installDir)
    }
    if (opts.nsis === '1' && !(await hasInstallSpace(request, opts['unpacked-kib']))) {
      return fail('Insufficient space to unpack and install Orcab after backup.')
    }
    // Copying and hashing a complete installation can outlast the initial ownership check.
    const current = await host.inspectRegistrations()
    const idle = await host.collectQuiescence({ paths: local })
    if (
      !current.ok ||
      current.runningIdentity?.installMode !== 'current' ||
      guard.registrationDigest !== evidenceDigest(current.registrations) ||
      !idle.ok ||
      idle.inventoryHash !== guard.inventoryHash
    ) {
      return fail('The installation owner or running processes changed during backup.')
    }
  }
  const claimed = consumeRegistrationGuard({
    root,
    installDir,
    registrations: registration.registrations,
    session,
    version,
    installer
  })
  if (!claimed.ok) {
    return fail(claimed.reason)
  }
  if (!guard.rollback) {
    const authorized = await adapter.markRecoveryWrite({
      paths: local,
      ...guard.binding,
      intentDigest: evidenceDigest(guard.intent)
    })
    if (!authorized.ok) {
      return fail(authorized.detail)
    }
  }
  if (scenario.operation === 'replaceOfficial') {
    const removed = await host.uninstallOwned(source)
    if (!removed.ok) {
      return fail(removed.reason)
    }
  }
  return { ok: true }
}

async function preflightRollback(host, root, source, shared, switchGuard) {
  const { installer, installVersion: version } = shared
  const verified = await host.verifyPackages({ targetId: 'previousFork' })
  const age = Date.now() - Date.parse(switchGuard.checkedAt)
  const journal = readEvidence(join(root, 'recovery-state.json'))
  const pkg = verified.packages?.find((item) => item.kind === 'verifiedFork')
  if (
    !pkg ||
    !switchGuard.consumed ||
    switchGuard.targetId !== 'previousFork' ||
    switchGuard.targetVersion !== version ||
    switchGuard.digest !== pkg.sha256 ||
    switchGuard.sourceDigest !== evidenceDigest(source) ||
    resolve(installer) !== host.store.fileFor(pkg) ||
    !Number.isSafeInteger(age) ||
    age < 0 ||
    age > 1800000 ||
    journal?.step !== 'switch' ||
    journal.attempts?.switch !== 1 ||
    journal.operationId !== switchGuard.operationId ||
    journal.suspension?.token !== switchGuard.suspensionToken ||
    journal.recoveryPoint?.id !== switchGuard.recoveryPointId
  ) {
    return fail('Invalid rollback session.')
  }
  const claimed = writeNewEvidence(join(root, `${SWITCH_GUARD_FILE}.child`), {
    id: switchGuard.id
  })
  if (!claimed.ok) {
    return fail(claimed.reason)
  }
  return publishRegistrationGuard(root, { ...shared, rollback: true })
}

async function prepareInstall(command, request, registration, source, scenario) {
  const { host, adapter, opts, local } = command
  const { root, file, installDir, installer, session, version } = request
  const quiet = await host.collectQuiescence({ paths: local })
  if (!quiet.ok) {
    return fail(quiet.reason)
  }
  const shared = {
    session,
    installer,
    installDir,
    installVersion: version,
    operation: scenario.operation,
    targetId: scenario.targetId,
    companionDigest: scenario.companion && evidenceDigest(scenario.companion),
    registrationDigest: evidenceDigest(registration.registrations),
    inventoryHash: quiet.inventoryHash
  }
  const switchGuard = readEvidence(join(root, SWITCH_GUARD_FILE))
  if (switchGuard) {
    if (scenario.companion) {
      return fail('Rollback requires a single registered installation.')
    }
    return preflightRollback(host, root, source, shared, switchGuard)
  }
  const cancelled = await cancelledFreshBuild(root, scenario, registration)
  if (!cancelled.ok) {
    return cancelled
  }
  const prepared = await host.store.prepare({ scenario, source, installer, version })
  if (!prepared.ok) {
    return fail(prepared.reason)
  }
  const incoming = await host.store.captureCurrent(installer, version)
  if (!incoming.ok) {
    return fail(incoming.reason)
  }
  await mkdir(root, { recursive: true })
  const space = await host.checkSpace({ paths: local, packages: prepared.packages })
  const backupBytes = prepared.manualBackup ? await installationBytes(installDir) : 0
  if (
    !space.ok ||
    !Number.isSafeInteger(space.freeBytes) ||
    !Number.isSafeInteger(backupBytes) ||
    space.freeBytes < space.requiredBytes + backupBytes
  ) {
    return fail('Insufficient recovery space.')
  }
  const plannedId = randomUUID()
  const retired = await adapter.retire({
    paths: local,
    sourceBuildId: source?.displayVersion ?? cancelled.version,
    successor: {
      operationId: plannedId,
      targetId: 'currentFork',
      buildId: version,
      sha256: incoming.current.sha256,
      registration: shared.registrationDigest,
      inventoryHash: quiet.inventoryHash
    }
  })
  if (!retired.ok) {
    return fail(retired.detail)
  }
  const operationId = retired.transition?.operationId ?? plannedId
  const point = await adapter.createAndVerifyRecoveryPoint({ paths: local, operationId })
  if (!point.ok) {
    return fail(point.detail)
  }
  const packages = prepared.packages.map((pkg) =>
    pkg.point ? pkg : { ...pkg, point: { ...point.recoveryPoint, facts: point.facts } }
  )
  for (const pkg of packages) {
    const checked = await adapter.inspectCopy({ paths: local, recoveryPoint: pkg.point })
    if (!checked.ok) {
      return fail(checked.detail)
    }
  }
  const input = {
    operationId,
    targetId: 'currentFork',
    selection: 'snapshot',
    recoveryPoint: point.recoveryPoint
  }
  const captured = await adapter.captureBusinessExpectation({ ...input, paths: local })
  if (!captured.ok || !captured.expectation) {
    return fail(captured.detail ?? 'Cannot capture business data.')
  }
  const intent = {
    ...input,
    expectation: captured.expectation,
    packages,
    ...(prepared.manualBackup && {
      inventoryDigest: prepared.inventoryDigest,
      manualBackup: await preserveManualInstall(root, source, point.recoveryPoint)
    }),
    incoming: incoming.current
  }
  const binding = { operationId, token: randomUUID(), expectedBuildId: version }
  const ownerPid = Number(opts['installer-pid']) || null
  if (ownerPid !== null && (!Number.isSafeInteger(ownerPid) || ownerPid <= 0)) {
    return fail('Invalid installer owner.')
  }
  const pending = publishRegistrationGuard(root, {
    ...shared,
    phase: 'preparing',
    ownerPid,
    binding,
    intent,
    point: point.recoveryPoint,
    sourceBuildId: source?.displayVersion ?? version,
    packagesDigest: evidenceDigest(packages)
  })
  if (!pending.ok) {
    return fail(pending.reason)
  }
  await commitHistory(root, retired.transition)
  const suspended = await adapter.precheckAndSuspend({
    newToken: binding.token,
    paths: local,
    operationId,
    expectedBuildId: version,
    sourceBuildId: source?.displayVersion,
    suspensionScope: 'supported-version',
    ownershipResolved: true,
    writersStopped: true
  })
  if (!suspended.ok) {
    return fail(suspended.detail)
  }
  if (suspended.suspension.token !== binding.token) {
    return fail('Unexpected suspension token.')
  }
  if (suspended.preflight.inventoryHash !== quiet.inventoryHash) {
    return fail('Inventory changed while capturing the rollback copy.')
  }
  if (
    scenario.operation === 'replaceOfficial' &&
    !readEvidence(join(root, 'packages', 'inventory.json'))
  ) {
    const original = packages.find((pkg) => pkg.kind === 'officialBaseline')
    if (!preserveOfficialPair(root, original, source.displayVersion)) {
      return fail('Original installer and verified copy could not be paired.')
    }
    host.store.save(packages)
  }
  const preparedGuard = readEvidence(file)
  if (
    preparedGuard?.binding?.operationId !== operationId ||
    preparedGuard.cancelRequested ||
    readEvidence(`${file}.claimed`)
  ) {
    return fail('Lost installer ownership.')
  }
  const result = writeNewEvidence(
    file,
    {
      ...preparedGuard,
      phase: 'ready',
      processes: quiet.processesStopped,
      writers: quiet.writersStopped,
      replay: quiet.botsAndConnectorsStopped
    },
    { overwrite: true }
  )
  return { ...result, operation: scenario.operation, targetId: scenario.targetId }
}
