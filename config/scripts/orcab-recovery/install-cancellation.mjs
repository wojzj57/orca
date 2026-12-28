import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { priorInstallOperation } from './recovery-history.mjs'
import {
  clearGuard,
  evidenceDigest,
  GUARD_FILE_NAME,
  readEvidence,
  writeNewEvidence
} from './recovery-evidence.mjs'

const receipt = 'installation-cancelled.json'
const denied = (reason) => ({ ok: false, code: 'registration-unsafe', details: [reason] })

function owns(guard, opts) {
  return Boolean(
    guard &&
    opts.session &&
    guard.session === opts.session &&
    guard.installer === opts.installer &&
    guard.installVersion === opts.version &&
    (!guard.ownerPid || Number(opts['installer-pid']) === guard.ownerPid) &&
    (!opts.token || opts.token === guard.binding?.token) &&
    (!opts['operation-id'] || opts['operation-id'] === guard.binding?.operationId)
  )
}

async function cancelClaimedInstall({
  file,
  guard,
  root,
  abandoned,
  host,
  paths,
  adapter,
  claim,
  nonce
}) {
  const current = readEvidence(file)
  if (
    current?.id !== guard.id ||
    current.consumed ||
    evidenceDigest(current) !== evidenceDigest(guard)
  ) {
    return denied('Preflight changed.')
  }
  const operation = readEvidence(join(root, 'orcab-operation.json'))
  const sentinel = readEvidence(join(root, 'orcab-suspension.json'))
  const binding = guard.binding
  if (
    (operation &&
      (operation.operationId !== binding.operationId ||
        operation.token !== binding.token ||
        operation.expectedBuildId !== binding.expectedBuildId ||
        !['pending', 'cancelled'].includes(operation.phase))) ||
    (sentinel &&
      (sentinel.operationId !== binding.operationId ||
        sentinel.token !== binding.token ||
        sentinel.buildId !== binding.expectedBuildId))
  ) {
    return denied('Preflight token or stage changed.')
  }
  if (!sentinel) {
    if (
      operation ||
      guard.phase !== 'preparing' ||
      !abandoned ||
      !guard.ownerPid ||
      !(await host.ownerExited(guard.ownerPid))
    ) {
      return denied('Missing suspension evidence.')
    }
  } else {
    const local = { ...paths, installDir: guard.installDir }
    const quiet = await host.collectQuiescence({ paths: local })
    if (!quiet.ok) {
      writeNewEvidence(file, { ...guard, cancelRequested: true }, { overwrite: true })
      return denied('Awaiting quiescence before cancelling.')
    }
    if (!operation) {
      if (guard.phase !== 'preparing') {
        return denied('Missing operation journal.')
      }
      const repaired = await adapter.recordSuspension({
        ...local,
        ...binding,
        sourceBuildId: guard.sourceBuildId
      })
      if (!repaired.ok) {
        return denied(repaired.detail)
      }
    }
    if (operation?.phase !== 'cancelled') {
      const cancelled = await adapter.releaseSuspension({ paths: local, ...binding })
      if (!cancelled.ok) {
        return denied(cancelled.detail)
      }
    }
    const verified = await adapter.verifyIssuedRelease({
      ...local,
      expectedBuildId: guard.sourceBuildId
    })
    if (!verified.ok) {
      return denied(verified.detail)
    }
  }
  if (readEvidence(file)?.id !== guard.id || readEvidence(claim)?.nonce !== nonce) {
    return denied('Lost preflight ownership.')
  }
  // An abandoned guard before suspension must not overwrite the prior cancellation receipt.
  if (sentinel) {
    writeNewEvidence(
      join(root, receipt),
      {
        id: guard.id,
        operation: guard.operation,
        registrationDigest: guard.registrationDigest,
        session: guard.session,
        installer: guard.installer,
        installVersion: guard.installVersion,
        ownerPid: guard.ownerPid,
        binding: guard.binding
      },
      { overwrite: true }
    )
  }
  clearGuard(file, guard.id)
  return { ok: true, cancelled: true }
}

export async function cancelInstall({ opts, host, paths, adapter, abandoned = false }) {
  const root = paths.recoveryRoot
  const file = join(root, GUARD_FILE_NAME)
  const guard = readEvidence(file)
  if (!guard) {
    const previous = readEvidence(join(root, receipt))
    return owns(previous, opts) ? { ok: true, cancelled: true } : denied('No matching preflight.')
  }
  if (
    guard.rollback ||
    guard.consumed ||
    !guard.id ||
    !['preparing', 'ready'].includes(guard.phase) ||
    !guard.binding?.token ||
    !guard.binding.operationId ||
    guard.binding.expectedBuildId !== guard.installVersion ||
    readEvidence(join(root, 'switch-guard.json')) ||
    readEvidence(join(root, 'recovery-state.json'))
  ) {
    return denied('Installation may have crossed the write boundary.')
  }
  if (!owns(guard, opts)) {
    if (
      !abandoned ||
      !guard.ownerPid ||
      opts.token ||
      opts['operation-id'] ||
      !(await host.ownerExited(guard.ownerPid))
    ) {
      return denied('Another installer owns recovery.')
    }
  } else if (abandoned && !guard.cancelRequested) {
    return denied('An installation is already in progress.')
  }
  const registration = await host.inspectRegistrations()
  if (!registration.ok || guard.registrationDigest !== evidenceDigest(registration.registrations)) {
    return denied('Registration changed.')
  }
  const claim = `${file}.claimed`
  const nonce = randomUUID()
  if (!writeNewEvidence(claim, { id: guard.id, action: 'cancel', nonce }).ok) {
    return denied('Another action owns recovery.')
  }
  try {
    return await cancelClaimedInstall({
      file,
      guard,
      root,
      abandoned,
      host,
      paths,
      adapter,
      claim,
      nonce
    })
  } finally {
    if (readEvidence(claim)?.nonce === nonce) {
      const { rmSync } = await import('node:fs')
      if (readEvidence(claim)?.nonce === nonce) {
        rmSync(claim, { force: true })
      }
    }
  }
}

export async function cancelledFreshBuild(root, scenario, registration) {
  let op
  try {
    op = await priorInstallOperation(root)
  } catch {
    return denied('Unable to verify the previous installation history.')
  }
  if (!op || op.phase !== 'cancelled') {
    return { ok: true }
  }
  const prior = readEvidence(join(root, receipt))
  if (prior?.operation !== 'freshInstall' || prior.binding?.operationId !== op.operationId) {
    return scenario.operation === 'freshInstall'
      ? denied('Missing prior fresh-install cancellation.')
      : { ok: true }
  }
  if (
    scenario.operation !== 'freshInstall' ||
    registration.registrations.some((row) => row.status !== 'absent') ||
    prior.registrationDigest !== evidenceDigest(registration.registrations) ||
    prior.binding.token !== op.token ||
    !prior.installVersion ||
    prior.binding.expectedBuildId !== prior.installVersion ||
    op.sourceBuildId !== prior.installVersion ||
    op.expectedBuildId !== prior.installVersion
  ) {
    return denied('The cancelled fresh installation cannot be verified.')
  }
  return { ok: true, version: prior.installVersion }
}
