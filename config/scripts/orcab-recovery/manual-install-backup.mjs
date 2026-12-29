import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, realpath, rm, stat, statfs } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { evidenceDigest, readEvidence, writeNewEvidence } from './recovery-evidence.mjs'
import { sameInstallLocation } from './windows-install-registry.mjs'

export async function canonicalDirectory(path) {
  return (
    (await lstat(path)).isDirectory() &&
    sameInstallLocation(await realpath(path), path) &&
    sameInstallLocation(resolve(path), path)
  )
}

async function plainEntry(path) {
  const entry = await lstat(path)
  if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) {
    throw new Error('The installation contains an unsupported link or special file.')
  }
  return entry
}

export async function installationBytes(path) {
  const entry = await plainEntry(path)
  if (entry.isFile()) {
    return entry.size
  }
  let size = 0
  for (const name of await readdir(path)) {
    size += await installationBytes(join(path, name))
  }
  return size
}

// NSIS stages both the archive and its expanded contents, then copies the app and caches the installer.
export async function hasInstallSpace({ root, session, installDir, installer }, unpackedKiB) {
  const unpacked = Number(unpackedKiB) * 1024
  if (!Number.isSafeInteger(unpacked) || unpacked <= 0) {
    return false
  }
  const media = (await stat(installer)).size
  const volumes = new Map()
  for (const [path, bytes] of [
    [session, media + unpacked],
    [installDir, unpacked],
    [root, media]
  ]) {
    const { dev } = await stat(path)
    const needed = (volumes.get(dev) ?? 0) + bytes
    const { bsize, bavail } = await statfs(path)
    if (!Number.isSafeInteger(needed) || !(bsize * bavail >= needed)) {
      return false
    }
    volumes.set(dev, needed)
  }
  return true
}

async function treeDigest(path, destination) {
  if ((await plainEntry(path)).isDirectory()) {
    if (destination) {
      await mkdir(destination)
    }
    const entries = []
    for (const name of (await readdir(path)).sort()) {
      entries.push([
        name,
        await treeDigest(join(path, name), destination && join(destination, name))
      ])
    }
    return evidenceDigest({ entries })
  }
  if (destination) {
    await copyFile(path, destination, constants.COPYFILE_EXCL)
  }
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) {
    hash.update(bytes)
  }
  return hash.digest('hex')
}

// Old manual builds have no sentinel-aware installer. Never advertise these bytes as a rollback target.
export async function preserveManualInstall(root, source, point) {
  if (!(await canonicalDirectory(root)) || !(await canonicalDirectory(source.installLocation))) {
    throw new Error('Cannot isolate the manual installation backup.')
  }
  const id = randomUUID()
  const folder = join(root, `manual-${id}`)
  await mkdir(folder)
  try {
    const target = join(folder, 'application')
    const digest = await treeDigest(source.installLocation, target)
    const manifest = { id, source, point, digest }
    if (
      (await treeDigest(target)) !== digest ||
      !writeNewEvidence(join(folder, 'manifest.json'), manifest).ok
    ) {
      throw new Error('The manual installation backup could not be verified.')
    }
    return { id, digest: evidenceDigest(manifest) }
  } catch (error) {
    if (await canonicalDirectory(folder)) {
      await rm(folder, { recursive: true, force: true })
    }
    throw error
  }
}

export async function matchesManualInstall(root, source, point, backup) {
  if (!/^[a-f0-9-]{36}$/.test(backup?.id)) {
    return false
  }
  const folder = join(root, `manual-${backup.id}`)
  if (!(await canonicalDirectory(folder))) {
    return false
  }
  const manifest = readEvidence(join(folder, 'manifest.json'))
  return (
    manifest?.id === backup.id &&
    evidenceDigest(manifest) === backup.digest &&
    evidenceDigest(source) === evidenceDigest(manifest.source) &&
    evidenceDigest(point) === evidenceDigest(manifest.point) &&
    (await treeDigest(join(folder, 'application'))) === manifest.digest &&
    (await treeDigest(source.installLocation)) === manifest.digest
  )
}
