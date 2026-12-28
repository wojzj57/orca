import { randomBytes } from 'node:crypto'
import { join, dirname } from 'node:path'
import { lstat, link, writeFile, rm, readFile } from 'node:fs/promises'
import { evidenceDigest } from './recovery-evidence.mjs'

const refuse = (reason) => ({ ok: false, code: 'quiescence-unproven', details: [reason] })

async function trustedDirectory(path) {
  const info = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
  })
  if (info && (!info.isDirectory() || info.isSymbolicLink())) {
    throw new Error('Unsafe profile maintenance path.')
  }
}

export async function acquireRecoveryMaintenance(root) {
  for (let path = root; dirname(path) !== path; path = dirname(path)) {
    await trustedDirectory(path)
  }
  const directory = join(root, '.profile-state-access')
  for (const name of ['', 'participants', 'candidates', 'maintenance']) {
    await trustedDirectory(join(directory, name))
  }
  const { acquireProfileStateMaintenance } =
    await import('../../../src/main/persistence/profile-state/access/profile-state-access.ts')
  return acquireProfileStateMaintenance(root)
}

// Exercise exclusive publication on the actual first-start volume before restoring any data.
async function checkAdmissionVolume(root, point) {
  if (!point?.verified || !/^[a-z0-9_-]+$/i.test(point.id)) {
    return false
  }
  const directory = join(root, 'points', point.id)
  const nonce = randomBytes(10).toString('hex')
  const stage = join(directory, `probe-${nonce}.tmp`)
  const published = join(directory, `link-${nonce}.tmp`)
  try {
    for (const path of [root, join(root, 'points'), directory]) {
      await trustedDirectory(path)
    }
    await writeFile(stage, nonce, { flag: 'wx', mode: 0o600 })
    try {
      await link(stage, published)
      try {
        return String(await readFile(published, 'utf8')) === nonce
      } finally {
        await rm(published)
      }
    } finally {
      await rm(stage)
    }
  } catch {
    return false
  }
}

export async function withRecoveryMaintenance(input, observed, run) {
  const { host, paths, store } = input
  if (!observed && input.mode === 'cancel') {
    return refuse('No recovery in progress.')
  }
  if (
    input.mode !== 'cancel' &&
    (!observed?.intent || ['prepared', 'restoring'].includes(observed.step))
  ) {
    const verified = await host.verifyPackages({ paths, targetId: input.targetId })
    if (!verified.ok) {
      return { ok: false, code: 'package-untrusted', details: [verified.reason] }
    }
    if (
      input.targetId === 'previousFork' &&
      !(await checkAdmissionVolume(
        paths.recoveryRoot,
        verified.packages.find((pkg) => pkg.kind === 'verifiedFork')?.point
      ))
    ) {
      return refuse('This recovery volume cannot safely publish first-start approval.')
    }
  }
  let lease
  try {
    lease = await acquireRecoveryMaintenance(paths.userDataPath)
  } catch {
    return refuse('Another writer owns this profile or exclusive access is unavailable.')
  }
  const protectedCall =
    (fn) =>
    async (...args) => {
      lease.assertActive()
      const result = await fn(...args)
      lease.assertActive()
      return result
    }
  try {
    const ownedStore = {
      ...store,
      load: protectedCall(store.load),
      save: protectedCall(store.save)
    }
    const current = await ownedStore.load(paths.recoveryRoot)
    if (evidenceDigest(current ?? null) !== evidenceDigest(observed ?? null)) {
      return refuse('The recovery transaction changed before exclusive access.')
    }
    const ownedHost = {
      ...host,
      checkWriters: protectedCall(host.checkWriters),
      applySwitch: protectedCall(host.applySwitch)
    }
    return await protectedCall(run)({ ...input, store: ownedStore, host: ownedHost })
  } finally {
    lease.release()
  }
}
