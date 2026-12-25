// Display-only brand name for the private Windows x64 fork; internal app.name, paths and update feeds stay 'Orca'.
export const ORCA_APP_NAME = 'Orca'
export const ORCAB_APP_NAME = 'Orcab'

export const FORK_IDENTITY_FILE = 'orca-fork-identity.json'
export const FORK_IDENTITY_SCHEMA_VERSION = 1
export const FORK_IDENTITY_PRODUCT = 'com.wojzj57.orca'
export const FORK_BRAND_ARGUMENT = '--orca-fork-brand'

export function isValidForkIdentity(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const keys = Object.keys(value)
  return (
    keys.length === 2 &&
    'schemaVersion' in value &&
    'product' in value &&
    value.schemaVersion === FORK_IDENTITY_SCHEMA_VERSION &&
    value.product === FORK_IDENTITY_PRODUCT
  )
}

export function readForkBrandFromIdentity(bytes: string | Buffer): string | null {
  let value: unknown
  try {
    value = JSON.parse(typeof bytes === 'string' ? bytes : bytes.toString('utf8'))
  } catch {
    return null
  }
  return isValidForkIdentity(value) ? ORCAB_APP_NAME : null
}

/** Only the packaged Windows x64 fork carries the trusted identity file. */
export function readForkBrandFromResources(options: {
  platform: NodeJS.Platform
  isPackaged: boolean
  resourcesPath: string | null | undefined
  readFileSync: (path: string) => string | Buffer
  join: (...parts: string[]) => string
}): string | null {
  const { platform, isPackaged, resourcesPath, readFileSync, join } = options
  if (platform !== 'win32' || !isPackaged || !resourcesPath) {
    return null
  }
  try {
    return readForkBrandFromIdentity(readFileSync(join(resourcesPath, FORK_IDENTITY_FILE)))
  } catch {
    return null
  }
}

export function readForkBrandArgument(argv: readonly string[]): string | null {
  return argv.includes(FORK_BRAND_ARGUMENT) ? ORCAB_APP_NAME : null
}

/** Official, dev and other platforms keep the documented name. */
export function resolveDisplayAppName(forkBrand: string | null): string {
  return forkBrand ?? ORCA_APP_NAME
}
