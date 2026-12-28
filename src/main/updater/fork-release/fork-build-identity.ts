import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  FORK_RELEASE_PRODUCT,
  isForkBVersion
} from '../../../shared/updater/fork-release-update-policy'

/** Packaged by electron-builder's extraResources only for ORCA_FORK_RELEASE=1 Windows x64 a/b builds. */
export const FORK_IDENTITY_FILE_NAME = 'orca-fork-identity.json'

export type ForkBuildIdentityReader = () => boolean | Promise<boolean>

type ForkIdentity = { schemaVersion?: unknown; product?: unknown }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Runtime identity: no build-machine env var, no URL, no trust switch. */
export async function readForkBuildIdentity(
  resourcesPath: string,
  readText: (path: string) => Promise<string | null> = readLocalIdentityText
): Promise<{ ok: true } | { ok: false; reason: 'missing' | 'damaged' | 'conflict' }> {
  // A read failure must not be cached as a definitively invalid marker.
  const text = await readText(join(resourcesPath, FORK_IDENTITY_FILE_NAME))
  if (text === null) {
    return { ok: false, reason: 'missing' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'damaged' }
  }
  if (!isRecord(parsed)) {
    return { ok: false, reason: 'damaged' }
  }
  const identity: ForkIdentity = parsed
  const keys = Object.keys(parsed).sort()
  if (
    identity.schemaVersion !== 1 ||
    identity.product !== FORK_RELEASE_PRODUCT ||
    keys.length !== 2 ||
    keys[0] !== 'product' ||
    keys[1] !== 'schemaVersion'
  ) {
    return { ok: false, reason: 'conflict' }
  }
  return { ok: true }
}

async function readLocalIdentityText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    const code: string | undefined =
      error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined
    if (code === 'ENOENT') {
      return null
    }
    throw error
  }
}

/** Win32 x64, packaged, valid marker and a legal b version must all hold to enable the Fork strategy. */
export async function isPackagedForkReleaseClient(options: {
  version: string
  isPackaged: boolean
  platform: NodeJS.Platform
  arch: string
  resourcesPath?: string
  readIdentity?: (resourcesPath: string) => Promise<{ ok: boolean }>
}): Promise<boolean> {
  const { version, isPackaged, platform, arch } = options
  if (!isPackaged || platform !== 'win32' || arch !== 'x64' || !isForkBVersion(version)) {
    return false
  }
  const resourcesPath = options.resourcesPath ?? process.resourcesPath
  const identity = options.readIdentity
    ? await options.readIdentity(resourcesPath)
    : await readForkBuildIdentity(resourcesPath)
  return identity.ok === true
}
