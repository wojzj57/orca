import { dirname, isAbsolute, join, resolve } from 'node:path'
import { classify, sqliteGroup } from './inventory-classification'
import { assertSafeRelativePath, isRecord, sha256 } from './local-recovery-fs'
import {
  COPIES_DIRECTORY,
  copyPath,
  entryKey,
  manifestPath,
  readManifest,
  recoveryPointDirectory,
  serialize,
  verifyRecoveryPointCopy,
  type RecoveryManifest
} from './recovery-manifest'
import {
  validateBusinessDocuments,
  verifyLiveBusinessData,
  type VerifiedBusinessCopy
} from './restart-business-data'
import { SEALED_DIRECTORY, sealCopyPath, sealManifestPath, verifySeal } from './sealing'
import type {
  DataLayoutInput,
  RecoveryFs,
  RecoveryPoint,
  RestartCheckInput,
  RestartCheckOk,
  Seal
} from './types'

const LIVE_CHECK = 'live-business-state'
const LAYOUT = 'orcab-business-expectation-v1'

type Binding = {
  operationId: string
  targetId: string
  selection: 'latest' | 'snapshot'
  seal?: Seal | null
}
type SourceInput = DataLayoutInput & { fs: RecoveryFs; recoveryPoint: RecoveryPoint }
type VerificationInput = RestartCheckInput & Partial<Binding> & { expectation?: unknown }
type BusinessExpectation = {
  layout: typeof LAYOUT
  selection: Binding['selection']
  digest: string
}

function requireEvidence(valid: unknown): asserts valid {
  if (!valid) {
    throw new Error('Unverifiable business evidence')
  }
}

async function requirePlainPath(
  input: SourceInput,
  file: string,
  directory = false
): Promise<void> {
  const root = resolve(input.recoveryRoot)
  const parts = [resolve(file)]
  while (parts[0] !== root) {
    const parent = dirname(parts[0])
    requireEvidence(parent !== parts[0])
    parts.unshift(parent)
  }
  for (const path of parts) {
    const stat = await input.fs.lstat(path)
    requireEvidence(
      stat &&
        !stat.isSymbolicLink() &&
        (directory || path !== parts.at(-1) ? stat.isDirectory() : stat.isFile())
    )
  }
}

async function verifiedPoint(input: SourceInput): Promise<RecoveryManifest> {
  const { fs, recoveryRoot, recoveryPoint: point } = input
  requireEvidence(typeof point.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(point.id))
  requireEvidence(
    [input.userDataPath, input.orcaHome, recoveryRoot, ...(input.extraRoots ?? [])].every(
      isAbsolute
    )
  )
  const path = manifestPath(recoveryRoot, point.id)
  requireEvidence(resolve(point.manifestPath) === resolve(path))
  await requirePlainPath(input, path)
  const manifest = await readManifest(fs, path)
  requireEvidence(
    manifest && manifest.id === point.id && manifest.inventoryHash === point.inventoryHash
  )
  if (manifest.entries.length) {
    await requirePlainPath(
      input,
      join(recoveryPointDirectory(recoveryRoot, point.id), COPIES_DIRECTORY),
      true
    )
  }
  requireEvidence((await verifyRecoveryPointCopy(fs, recoveryRoot, manifest)) === null)
  return manifest
}

async function verifiedSealCopies(input: SourceInput, seal: Seal): Promise<VerifiedBusinessCopy[]> {
  const { fs, recoveryRoot } = input
  requireEvidence(typeof seal.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(seal.id))
  const path = sealManifestPath(recoveryRoot, seal.id)
  requireEvidence(resolve(seal.manifestPath) === resolve(path))
  await requirePlainPath(input, path)
  if (seal.entryCount) {
    const directory = recoveryPointDirectory(recoveryRoot, `${SEALED_DIRECTORY}/${seal.id}`)
    await requirePlainPath(input, join(directory, COPIES_DIRECTORY), true)
  }
  const bytes = await fs.readFile(path)
  requireEvidence((await verifySeal(fs, recoveryRoot, { ...seal, manifestPath: path })) === null)
  requireEvidence(sha256(bytes) === sha256(await fs.readFile(path)))
  const manifest: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'))
  requireEvidence(
    isRecord(manifest) &&
      Array.isArray(manifest.copies) &&
      manifest.copies.length === seal.entryCount
  )
  return manifest.copies.map((row: unknown) => {
    requireEvidence(
      isRecord(row) &&
        typeof row.key === 'string' &&
        typeof row.sha256 === 'string' &&
        typeof row.size === 'number' &&
        (row.profileId === undefined || typeof row.profileId === 'string')
    )
    const match = /^(userData|orcaHome|extra):(0|[1-9]\d*):(.+)$/.exec(row.key)
    requireEvidence(
      match && (match[1] === 'userData' || match[1] === 'orcaHome' || match[1] === 'extra')
    )
    assertSafeRelativePath(match[3])
    const { kind, exclude } = classify(match[3], match[1])
    requireEvidence(!exclude && kind === row.kind)
    return {
      key: row.key,
      kind,
      size: row.size,
      sha256: row.sha256,
      profileId: row.profileId,
      path: sealCopyPath(recoveryRoot, seal.id, row.key)
    }
  })
}

/** The persisted digest pins the immutable reference, never a reading of the post-switch tree. */
async function selectedSource(input: SourceInput & Partial<Binding>, point: RecoveryManifest) {
  const { fs, recoveryRoot, selection, seal, operationId, targetId } = input
  requireEvidence(
    typeof operationId === 'string' &&
      operationId.trim() &&
      typeof targetId === 'string' &&
      targetId.trim() &&
      (selection === 'latest' || selection === 'snapshot')
  )
  const sealed = seal ? await verifiedSealCopies(input, seal) : undefined
  const copies =
    selection === 'latest'
      ? sealed
      : point.entries.map((entry) => ({
          ...entry,
          key: entryKey(entry),
          path: copyPath(recoveryRoot, point.id, entryKey(entry))
        }))
  requireEvidence(copies)
  const byKey = new Map(copies.map((copy) => [copy.key, copy]))
  requireEvidence(byKey.size === copies.length)
  const retained = copies.filter((copy) => {
    if (copy.kind === 'sqlite-primary') {
      requireEvidence(fs.verifySqlite && fs.snapshotSqlite)
    } else if (copy.kind.startsWith('sqlite-')) {
      requireEvidence(byKey.get(sqliteGroup(copy.key))?.kind === 'sqlite-primary')
      return false
    }
    return true
  })
  const digest = sha256(
    serialize([
      LAYOUT,
      operationId,
      targetId,
      selection,
      [input.userDataPath, input.orcaHome, recoveryRoot, ...(input.extraRoots ?? [])].map((root) =>
        resolve(root)
      ),
      point.id,
      point.inventoryHash,
      seal?.id,
      seal?.inventoryHash,
      seal?.differenceHash,
      copies.map((copy) => [copy.key, copy.kind, copy.profileId, copy.size, copy.sha256])
    ])
  )
  const expectation: BusinessExpectation = { layout: LAYOUT, selection, digest }
  return { expectation, retained }
}

export async function captureBusinessExpectation(
  input: SourceInput & Binding
): Promise<{ ok: true; expectation: BusinessExpectation } | { ok: false; detail: string }> {
  try {
    const { expectation, retained } = await selectedSource(input, await verifiedPoint(input))
    await validateBusinessDocuments(input.fs, retained)
    return { ok: true, expectation }
  } catch {
    return { ok: false, detail: 'The selected business recovery copy cannot be verified' }
  }
}

export async function verifyAfterRestart(input: VerificationInput): Promise<RestartCheckOk> {
  const checks: RestartCheckOk['checks'][number][] = []
  const supplied = Array.isArray(input.businessChecks) ? input.businessChecks : []
  const reserved = supplied.some((check) => check?.name === LIVE_CHECK)
  const bound =
    'expectation' in input ||
    'operationId' in input ||
    'targetId' in input ||
    'selection' in input ||
    reserved
  let point: RecoveryManifest | undefined
  try {
    point = await verifiedPoint(input)
  } catch {
    // Return a negative check without exposing private paths or record contents.
  }
  checks.push(
    { name: 'recovery-point-manifest', passed: !!point, detail: 'Manifest identity and layout' },
    { name: 'verified-copy', passed: !!point, detail: 'Published copy checksums' }
  )
  for (const check of supplied) {
    if (check?.name !== LIVE_CHECK) {
      checks.push({
        name: check?.name,
        passed: check?.passed === true,
        detail: 'Post-startup business check'
      })
    }
  }
  if (bound) {
    let passed = false
    try {
      const expected = input.expectation
      requireEvidence(
        point &&
          !reserved &&
          isRecord(expected) &&
          expected.layout === LAYOUT &&
          expected.selection === input.selection
      )
      const { expectation, retained } = await selectedSource(input, point)
      requireEvidence(expectation.digest === expected.digest)
      passed = await verifyLiveBusinessData(input, retained)
    } catch {
      passed = false
    }
    checks.push({
      name: LIVE_CHECK,
      passed,
      detail: 'Selected business data in the restarted target'
    })
  }
  const allPassed = supplied.length > 0 && checks.every((check) => check.passed)
  if (bound && !allPassed) {
    return { verdict: 'inconsistent', checks }
  }
  return {
    verdict: allPassed ? 'consistent' : 'inconsistent',
    checks,
    disposition: {
      handle: input.suspension,
      outcome: allPassed ? 'complete' : 'fail',
      release: allPassed ? 'explicit' : 'none'
    }
  }
}
