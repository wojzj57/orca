// Pure contract for the packaged fork identity file and its electron-builder extraResources mapping.

import { readFileSync } from 'node:fs'
import { isAbsolute, join, normalize, relative, resolve } from 'node:path'

export const FORK_IDENTITY_FILE = 'orca-fork-identity.json'
export const FORK_IDENTITY_SOURCE = `resources/${FORK_IDENTITY_FILE}`
export const FORK_IDENTITY_SCHEMA_VERSION = 1
export const FORK_IDENTITY_PRODUCT = 'com.wojzj57.orca'
export const UPSTREAM_APP_ID = 'com.stablyai.orca'
export const FORK_WINDOW_TARGET = 'win32-x64'

const IDENTITY_KEYS = ['schemaVersion', 'product']
const RESOURCE_ROOT = resolve(import.meta.dirname, '../../..')

function fail(message) {
  throw new Error(message)
}

/** Reads the exact packaged identity object; no extra keys, wrong types or foreign product. */
export function readPackagedForkIdentity(bytes) {
  let value
  try {
    value = JSON.parse(
      typeof bytes === 'string' || Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes)
    )
  } catch {
    fail('Packaged fork identity is not valid UTF-8 JSON.')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('Packaged fork identity must be a JSON object.')
  }
  const keys = Object.keys(value)
  if (keys.length !== IDENTITY_KEYS.length || IDENTITY_KEYS.some((key) => !keys.includes(key))) {
    fail('Packaged fork identity must contain only schemaVersion and product.')
  }
  if (value.schemaVersion !== FORK_IDENTITY_SCHEMA_VERSION) {
    fail('Packaged fork identity has an unsupported schemaVersion.')
  }
  if (value.product !== FORK_IDENTITY_PRODUCT) {
    fail('Packaged fork identity product does not match the fork app id.')
  }
  return { schemaVersion: value.schemaVersion, product: value.product }
}

export function readForkIdentityFile(root = RESOURCE_ROOT) {
  return readPackagedForkIdentity(readFileSync(join(root, FORK_IDENTITY_SOURCE)))
}

/** Exact one-file mapping; globs would leak the identity into official builds. */
export function forkIdentityExtraResource() {
  return { from: FORK_IDENTITY_SOURCE, to: FORK_IDENTITY_FILE }
}

export function isForkWindowsX64Build({ env = {}, argv = [], platform = 'win32' } = {}) {
  return (
    env.ORCA_FORK_RELEASE === '1' &&
    env.ORCA_WINDOWS_ARM64_BUILD !== '1' &&
    !argv.includes('--arm64') &&
    (platform === 'win32' || argv.includes('--win') || argv.includes('--windows')) &&
    !argv.some((arg) => ['--mac', '-m', '--macos', '--linux', '-l'].includes(arg))
  )
}

/** The mapping must be a literal path to one file inside resources/, never a pattern. */
export function assertForkIdentityResource(resource, { root = RESOURCE_ROOT } = {}) {
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
    fail('Fork identity extraResource must be an object.')
  }
  if (Object.keys(resource).some((key) => !['from', 'to'].includes(key))) {
    fail('Fork identity extraResource must contain only from and to.')
  }
  if (resource.from !== FORK_IDENTITY_SOURCE || resource.to !== FORK_IDENTITY_FILE) {
    fail('Fork identity extraResource must copy the exact source to the exact destination.')
  }
  if (/[*?[\]{}]/.test(resource.from) || /[*?[\]{}]/.test(resource.to)) {
    fail('Fork identity extraResource must not use glob patterns.')
  }
  const from = resolve(root, resource.from)
  const rel = relative(resolve(root, 'resources'), from)
  if (rel.startsWith('..') || isAbsolute(rel) || normalize(rel) !== FORK_IDENTITY_FILE) {
    fail('Fork identity source must be the exact file under resources/.')
  }
  const to = normalize(resource.to)
  if (to.includes('/') || to.includes('\\') || to === '..' || to.startsWith('.')) {
    fail('Fork identity destination must be a single file name in the resources root.')
  }
  return resource
}

/** Verifies the packaging config's inclusion/exclusion decision for one build shape. */
export function collectForkIdentityConfigProblems({
  config,
  env = {},
  argv = [],
  platform = 'win32',
  identity = readForkIdentityFile()
} = {}) {
  const problems = []
  const expected = isForkWindowsX64Build({ env, argv, platform })
  const resources = Array.isArray(config.win?.extraResources) ? config.win.extraResources : []
  const matches = resources.filter(
    (item) => item && item.from === FORK_IDENTITY_SOURCE && item.to === FORK_IDENTITY_FILE
  )
  if (expected) {
    if (matches.length !== 1) {
      problems.push('Windows x64 fork builds must include exactly one fork identity extraResource.')
    } else {
      try {
        assertForkIdentityResource(matches[0])
      } catch (error) {
        problems.push(error.message)
      }
    }
    if (config.win?.appId !== identity.product) {
      problems.push('Fork identity product must match the packaged win.appId.')
    }
    for (const section of ['mac', 'linux']) {
      const extras = Array.isArray(config[section]?.extraResources)
        ? config[section].extraResources
        : []
      if (extras.some((item) => item?.from === FORK_IDENTITY_SOURCE)) {
        problems.push(`${section}.extraResources must not carry the fork identity.`)
      }
    }
    const files = Array.isArray(config.files) ? config.files : []
    if (files.some((entry) => typeof entry === 'string' && entry.includes(FORK_IDENTITY_FILE))) {
      problems.push('Fork identity must not be listed in app.asar files.')
    }
  } else if (
    matches.length > 0 ||
    resources.some(
      (item) => typeof item?.from === 'string' && item.from.includes(FORK_IDENTITY_FILE)
    ) ||
    resources.some((item) => typeof item?.to === 'string' && item.to.includes(FORK_IDENTITY_FILE))
  ) {
    problems.push('Official and ordinary dev builds must not carry the fork identity.')
  }
  return problems
}

/** Verifies the finished win-unpacked resources directory contains exactly the expected identity. */
export function collectPackagedIdentityProblems({
  resourcesDir,
  expected,
  read = readFileSync,
  exists = (path) => {
    try {
      read(path)
      return true
    } catch {
      return false
    }
  }
} = {}) {
  const problems = []
  const path = join(resourcesDir, FORK_IDENTITY_FILE)
  if (!expected) {
    if (exists(path)) {
      problems.push('Official or dev package must not contain the fork identity file.')
    }
    return problems
  }
  if (!exists(path)) {
    problems.push('Fork package is missing orca-fork-identity.json in resources/.')
    return problems
  }
  try {
    readPackagedForkIdentity(read(path))
  } catch (error) {
    problems.push(error.message)
  }
  return problems
}
