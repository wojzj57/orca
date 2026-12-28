import { PROFILE_STATE_DATABASE_FILE_NAME } from '../../../shared/orca-profiles/profile-state-storage-paths'
import type { InventoryEntry, RecoveryKind } from './types'

/** Exact cache/runtime directory names at any depth; no substring matching. */
const EXCLUDED_DIRECTORIES = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Crashpad',
  'logs',
  'blob_storage',
  'Session Storage',
  'Local Storage',
  'IndexedDB',
  'Service Worker',
  'CachedData',
  'updater-cache',
  'pending-updates',
  'installer-cache'
])

/** Exact filenames or tightly-scoped suffixes for locks, temporaries and rotating artifacts. */
const EXCLUDED_FILES = new Set([
  'session.lock',
  'managed-hook-install.lock',
  'connector-host-key.json',
  'bot-share-phone-credential-outbox.json',
  'profile-state.db.authority'
])

const PRIVATE_PROFILE_FILES = new Set([
  'orca-devices.json',
  'bot-share-devices.json',
  'orca-e2ee-keypair.json',
  'Local State',
  'Cookies',
  'Network/Cookies',
  'Login Data',
  'Login Data For Account'
])

const EXCLUDED_SUFFIXES = ['.lock', '.tmp', '.pid', '.sock', '.authority', '.pre-migration.db']

const ROTATING_ARTIFACTS = [
  /^orca-profile-index\.json\.bak$/,
  /^orca-data\.json\.bak\.\d+$/,
  /^profile-state\.db\.backup\.\d+-[0-9a-f-]+\.db$/,
  /^profile-state\.db\.sqlite-export\.\d+$/,
  /^profile-state\.db\.pending$/
]

const SQLITE_SUFFIXES: readonly { suffix: string; kind: RecoveryKind }[] = [
  { suffix: '-wal', kind: 'sqlite-wal' },
  { suffix: '-shm', kind: 'sqlite-shm' },
  { suffix: '-journal', kind: 'sqlite-journal' }
]

const BUSINESS_DATABASES = [
  'bot-items.sqlite',
  'bot-work.sqlite',
  'orchestration.db',
  'agent-session-domain.db',
  'agent-session-journal.db',
  'mobile-notification-dismissals.db',
  'agent-hooks/last-status.db',
  'agent-hooks/agent-identities.db'
] as const

export type BusinessDatabase = (typeof BUSINESS_DATABASES)[number]
export type DatabaseStore = BusinessDatabase | typeof PROFILE_STATE_DATABASE_FILE_NAME

function withinProfile(path: string): string {
  return path.replace(/^profiles\/[a-zA-Z0-9][a-zA-Z0-9_-]*\//, '')
}

export function databaseStore(relativePath: string): DatabaseStore | undefined {
  const path = withinProfile(relativePath.replaceAll('\\', '/'))
  if (path === PROFILE_STATE_DATABASE_FILE_NAME) {
    return path
  }
  return BUSINESS_DATABASES.find((name) => name === path)
}

function isDatabaseCache(relativePath: string): boolean {
  const path = withinProfile(sqliteGroup(relativePath.replaceAll('\\', '/')))
  return (
    path === 'orca-github-cache.db' ||
    path === 'orca-github-cache.json' ||
    path === 'agent-model-catalog.db' ||
    path === 'agent-model-catalog.json' ||
    path === 'ai-vault/session-search.sqlite' ||
    path === 'ai-vault/session-parse-cache.json' ||
    /^ai-vault\/session-parse-cache(?:\.v\d+)?\.sqlite$/.test(path)
  )
}

/** Only business state is recoverable: exclusion is by purpose and exact path, not filename substrings. */
export function classify(
  relativePath: string,
  root: InventoryEntry['root'] = 'userData'
): { kind: RecoveryKind; exclude?: string } {
  const parts = relativePath.split(/[\\/]/)
  const name = parts.at(-1) ?? relativePath
  if (
    parts.slice(0, -1).some((part) => EXCLUDED_DIRECTORIES.has(part)) ||
    (root === 'userData' && isDatabaseCache(relativePath))
  ) {
    return { kind: 'business', exclude: 'runtime-or-cache' }
  }
  const profilePath = withinProfile(parts.join('/'))
  if (
    EXCLUDED_FILES.has(name) ||
    (root === 'userData' &&
      PRIVATE_PROFILE_FILES.has(sqliteGroup(profilePath.replace(/^Partitions\/[^/]+\//, '')))) ||
    (root === 'orcaHome' &&
      (parts[0] === 'bot-tool-credentials' ||
        relativePath === 'bitbucket-credential.json' ||
        relativePath === 'bitbucket-credential.enc'))
  ) {
    return { kind: 'business', exclude: 'credential-or-lock' }
  }
  if (EXCLUDED_SUFFIXES.some((suffix) => sqliteGroup(name).endsWith(suffix))) {
    return { kind: 'business', exclude: 'lock-runtime-or-authority-marker' }
  }
  if (ROTATING_ARTIFACTS.some((pattern) => pattern.test(sqliteGroup(name)))) {
    return { kind: 'business', exclude: 'rotating-backup-or-export' }
  }
  for (const { suffix, kind } of SQLITE_SUFFIXES) {
    if (name.toLowerCase().endsWith(suffix)) {
      return { kind }
    }
  }
  if (/\.(?:sqlite3?|db)$/i.test(name)) {
    return { kind: 'sqlite-primary' }
  }
  if (parts.some((part) => part === 'attachments' || part === 'agent-session-attachments')) {
    return { kind: 'attachment' }
  }
  if (parts.some((part) => part === 'bots' || part === 'shared-agents')) {
    return { kind: 'bot-state' }
  }
  if (parts.some((part) => part === 'automations' || part === 'scheduling')) {
    return { kind: 'scheduler-state' }
  }
  if (
    parts.some(
      (part) =>
        part === 'connectors' ||
        part === 'connector-cloud' ||
        part === 'telegram' ||
        part === 'lark'
    )
  ) {
    return { kind: 'connector-state' }
  }
  return { kind: 'business' }
}

export function sqliteGroup(relativePath: string): string {
  return relativePath.replace(/-(?:wal|shm|journal)$/i, '')
}

/** Only an exact, same-root primary can own sidecars. Do not merge case or profile aliases. */
export function validSqliteFamilies(entries: readonly InventoryEntry[]): boolean {
  const families = new Map<string, Set<RecoveryKind>>()
  for (const entry of entries) {
    if (!entry.kind.startsWith('sqlite-')) {
      continue
    }
    const group = entry.sqliteGroup
    const suffix = SQLITE_SUFFIXES.find((item) => item.kind === entry.kind)?.suffix ?? ''
    if (!group || entry.relativePath !== group + suffix) {
      return false
    }
    const key = JSON.stringify([entry.root, entry.rootIndex, group])
    const kinds = families.get(key) ?? new Set<RecoveryKind>()
    if (kinds.has(entry.kind)) {
      return false
    }
    kinds.add(entry.kind)
    families.set(key, kinds)
  }
  for (const kinds of families.values()) {
    if (
      !kinds.has('sqlite-primary') ||
      (kinds.has('sqlite-journal') && (kinds.has('sqlite-wal') || kinds.has('sqlite-shm')))
    ) {
      return false
    }
  }
  return true
}

export function profileAccessPath(root: unknown, path: string) {
  return root === 'userData' && /^\.profile-state-access(?:[\\/]|$)/i.test(path)
}
