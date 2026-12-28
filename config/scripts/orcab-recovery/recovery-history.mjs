import { randomUUID, createHash } from 'node:crypto'
import { join } from 'node:path'
import { lstat, readFile, rename, mkdir, rm } from 'node:fs/promises'
import { evidenceDigest, writeNewEvidence } from './recovery-evidence.mjs'

const pending = 'orcab-history-transfer.json'
const controls = [
  'recovery-state.json',
  'orcab-suspension-release.json',
  'orcab-no-pending-replay.json',
  'orcab-suspension.json',
  'orcab-operation.json'
]
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const requireMatch = (value) => {
  if (!value) {
    throw new Error('Incomplete or conflicting recovery history. Preserve both copies.')
  }
}
async function stat(path) {
  return lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return null
  })
}
async function bytes(path) {
  const info = await stat(path)
  if (!info) {
    return null
  }
  requireMatch(info.isFile() && !info.isSymbolicLink())
  return readFile(path)
}
async function plain(path) {
  const info = await stat(path)
  requireMatch(info?.isDirectory() && !info.isSymbolicLink())
}
async function inspect(root) {
  const raw = await bytes(join(root, pending))
  if (!raw) {
    return null
  }
  const plan = JSON.parse(raw)
  requireMatch(
    plan?.version === 1 &&
      /^[a-f0-9-]{36}$/.test(plan.id) &&
      plan.next?.token &&
      plan.next.operationId &&
      ['official', 'previousFork', 'currentFork'].includes(plan.next.targetId)
  )
  const archive = join(root, 'history', plan.id)
  await plain(join(root, 'history'))
  await plain(archive)
  const saved = await bytes(join(archive, 'plan.json'))
  requireMatch(saved && saved.equals(raw))
  const sources = new Map()
  const remaining = []
  const nextFiles = new Map()
  for (const file of controls) {
    const source = join(root, file),
      destination = join(archive, file)
    const a = await bytes(source),
      b = await bytes(destination)
    const expected = plan.files[file]
    if (!expected) {
      requireMatch(file === controls[0] && !b)
      if (a) {
        nextFiles.set(file, JSON.parse(a))
      }
    } else if (b) {
      requireMatch(digest(b) === expected)
      sources.set(source, destination)
      if (a) {
        nextFiles.set(file, JSON.parse(a))
      }
    } else {
      requireMatch(a && digest(a) === expected)
      remaining.push({ source, destination, expected })
      sources.set(source, source)
    }
  }
  if (nextFiles.size) {
    requireMatch(!remaining.length && plan.next.targetId !== 'currentFork')
    const { operationId, token, buildId } = plan.next
    const sentinel = nextFiles.get(controls[3]),
      operation = nextFiles.get(controls[4]),
      journal = nextFiles.get(controls[0])
    requireMatch(
      !nextFiles.has(controls[1]) &&
        !nextFiles.has(controls[2]) &&
        sentinel?.operationId === operationId &&
        sentinel.token === token &&
        sentinel.buildId === buildId
    )
    if (operation) {
      requireMatch(
        operation.operationId === operationId &&
          operation.token === token &&
          operation.expectedBuildId === buildId &&
          operation.phase === 'pending' &&
          operation.sentinelDigest === evidenceDigest(sentinel)
      )
    }
    if (journal) {
      requireMatch(
        operation &&
          journal.step === 'suspend' &&
          journal.operationId === operationId &&
          journal.session === plan.next.session &&
          journal.suspension?.token === token &&
          journal.targetId === plan.next.targetId
      )
    }
  }
  return { plan, sources, remaining, nextFiles }
}
export async function priorInstallOperation(root) {
  const file = join(root, 'orcab-operation.json')
  const progress = await inspect(root)
  if (!progress) {
    const content = await bytes(file)
    return content && JSON.parse(content)
  }
  const { plan, sources } = progress
  requireMatch(plan.next.targetId === 'currentFork' && sources.has(file))
  const content = await bytes(sources.get(file))
  requireMatch(content && digest(content) === plan.files['orcab-operation.json'])
  const operation = JSON.parse(content)
  requireMatch(operation.operationId === plan.previousOperationId)
  return operation
}

export function rollbackPurpose(targetId, source, pkg, inventoryHash) {
  return {
    targetId,
    buildId: pkg.version,
    sha256: pkg.sha256,
    source: evidenceDigest(source),
    point: pkg.point?.id,
    inventoryHash
  }
}

const historyBinding = (paths, sourceBuildId, purpose) =>
  evidenceDigest({ paths, sourceBuildId, purpose })

export async function matchesPendingHistory(paths, state, source, pkg, inventoryHash) {
  try {
    const progress = await inspect(paths.recoveryRoot)
    const purpose = rollbackPurpose(state.targetId, source, pkg, inventoryHash)
    return (
      progress?.plan.id === state.historyId &&
      progress.plan.binding === historyBinding(paths, source.displayVersion, purpose)
    )
  } catch {
    return false
  }
}

export async function pendingHistory(root) {
  try {
    const progress = await inspect(root)
    if (!progress) {
      return null
    }
    const { next } = progress.plan
    return {
      step: 'archiving',
      result: 'in-progress',
      targetId: next.targetId,
      historyId: progress.plan.id,
      remaining: progress.remaining.length
    }
  } catch {
    return { step: 'archiving', result: 'in-progress', conflict: true }
  }
}

export async function transferHistory({
  paths,
  sourceBuildId,
  successor,
  fs,
  verify,
  startupAccepted
}) {
  const root = paths.recoveryRoot
  const { operationId, session, ...purpose } = successor
  const binding = historyBinding(paths, sourceBuildId, purpose)
  let progress = await inspect(root)
  if (progress) {
    requireMatch(progress.plan.binding === binding)
  }
  const original = (path) => progress?.sources.get(path) ?? path
  const hidden = (path) =>
    path === join(root, pending) ||
    (path === join(root, controls[0]) && progress && !progress.plan.files[controls[0]])
  const view = progress
    ? {
        ...fs,
        lstat: async (path) => (hidden(path) ? null : fs.lstat(original(path))),
        readFile: (path) => fs.readFile(original(path))
      }
    : fs
  const report = await verify({ ...paths, fs: view, expectedBuildId: sourceBuildId })
  if (!report.ok) {
    throw new Error(report.reason)
  }
  if (report.disposition === 'none') {
    requireMatch(!progress)
    return { ok: true }
  }
  const old = JSON.parse(Buffer.from(await view.readFile(join(root, controls[4]))).toString())
  if (old.terminalDigest && purpose.targetId === 'official') {
    requireMatch(await startupAccepted(view, root, old))
  }
  if (!progress) {
    const files = {}
    for (const file of controls) {
      const content = await bytes(join(root, file))
      if (content) {
        files[file] = digest(content)
      }
    }
    const plan = {
      version: 1,
      id: randomUUID(),
      binding,
      previousOperationId: old.operationId,
      files,
      next: {
        operationId,
        session,
        token: randomUUID(),
        buildId: purpose.buildId,
        targetId: purpose.targetId
      }
    }
    const history = join(root, 'history')
    await mkdir(history, { recursive: true })
    await plain(history)
    const archive = join(history, plan.id)
    await mkdir(archive)
    requireMatch(writeNewEvidence(join(archive, 'plan.json'), plan).ok)
    requireMatch(writeNewEvidence(join(root, pending), plan).ok)
    progress = await inspect(root)
  }
  requireMatch(progress?.plan.previousOperationId === old.operationId)
  for (const { source, destination, expected } of progress.remaining) {
    requireMatch(!(await stat(destination)) && digest(await bytes(source)) === expected)
    await rename(source, destination)
  }
  const done = await inspect(root)
  requireMatch(done && !done.remaining.length && done.plan.id === progress.plan.id)
  return {
    ok: true,
    transition: {
      ...done.plan.next,
      id: done.plan.id,
      started: done.nextFiles.has(controls[3]),
      recorded: done.nextFiles.has(controls[4])
    }
  }
}

export async function commitHistory(root, transition) {
  if (!transition) {
    return
  }
  const verified = await inspect(root)
  requireMatch(verified && verified.plan.id === transition.id && !verified.remaining.length)
  const { next } = verified.plan
  if (next.targetId === 'currentFork') {
    const guard = JSON.parse(await bytes(join(root, 'registration-guard.json')))
    requireMatch(
      guard?.binding?.operationId === next.operationId && guard.installVersion === next.buildId
    )
  } else {
    requireMatch(verified.nextFiles.get(controls[0])?.operationId === next.operationId)
  }
  await rm(join(root, pending))
}
export function matchesArchiveRequest(state, input) {
  return (
    input.host?.store &&
    !state.conflict &&
    (input.mode ?? 'run') === 'run' &&
    state.targetId === input.targetId &&
    ['official', 'previousFork'].includes(state.targetId) &&
    [input.session, input.operationId, input.token, input.confirmation].every((v) => v == null)
  )
}
export function historyNotice(state) {
  if (state?.step !== 'archiving') {
    return null
  }
  if (state.conflict) {
    return 'Conflicting archived recovery files. Preserve both copies and inspect the original operation.'
  }
  return state.targetId === 'currentFork'
    ? 'Resume the interrupted installer to complete its archive.'
    : 'Recovery history transfer is pending. Repeat the original target to continue.'
}
export function cachedTargetState(state, pkg, unavailable) {
  const target = pkg.kind === 'officialBaseline' ? 'official' : 'previousFork'
  const known =
    state?.result === 'succeeded' && state.targetId === 'official'
      ? 'The original public version is already installed.'
      : state?.conflict || (state?.step === 'archiving' && state.targetId !== target)
        ? historyNotice(state)
        : state?.unconfirmedTerminal
          ? 'Recovery data must be reverified.'
          : state?.result === 'in-progress' && state.targetId !== target
            ? 'A different recovery target owns this operation.'
            : state?.result === 'failed'
              ? 'The previous switch requires investigation.'
              : !pkg.verified || !pkg.point?.verified
                ? 'Missing verified installer or recovery point.'
                : target === 'official'
                  ? unavailable
                  : null
  return {
    availability: known ? 'unavailable' : 'not-preflighted',
    preflightChecked: false,
    unavailableReason:
      known ??
      'Cached only. Ownership, installer, data and stopped writers still require preflight.'
  }
}
export async function loadRecoveryState(root, path, read, inspectTerminal) {
  const history = await pendingHistory(root)
  if (history) {
    return history
  }
  const state = await read(path)
  if (
    state?.step === 'done' &&
    state.intent &&
    ['succeeded', 'in-progress'].includes(state.result)
  ) {
    const operation = await read(join(root, 'orcab-operation.json'))
    if (
      operation?.phase !== 'completed' ||
      operation.operationId !== state.operationId ||
      operation.intentDigest !== evidenceDigest(state.intent) ||
      operation.issuance?.terminalRequired !== true
    ) {
      throw new Error('Unbound terminal journal.')
    }
    if (
      operation.terminalDigest === undefined ||
      (state.result === 'in-progress' &&
        state.targetId === 'official' &&
        operation.terminalDigest ===
          evidenceDigest({ ...state, result: 'succeeded', publicHandoff: 'verified-offline-v1' }))
    ) {
      return { ...state, step: 'restartcheck', result: 'in-progress' }
    }
    if (operation.terminalDigest !== evidenceDigest(state)) {
      throw new Error('Terminal journal changed.')
    }
    if (inspectTerminal && !(await inspectTerminal(state, operation)).ok) {
      return { ...state, step: 'restartcheck', result: 'in-progress', unconfirmedTerminal: true }
    }
  }
  return state
}
