import { PROFILE_STATE_DATABASE_FILE_NAME } from '../../../shared/orca-profiles/profile-state-storage-paths'
import type { RecoveryKind } from './types'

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

/** Only business state is recoverable: exclusion is by purpose and exact path, not filename substrings. */
export function classify(relativePath: string): { kind: RecoveryKind; exclude?: string } {
  const parts = relativePath.split(/[\\/]/)
  const name = parts.at(-1) ?? relativePath
  if (parts.slice(0, -1).some((part) => EXCLUDED_DIRECTORIES.has(part))) {
    return { kind: 'business', exclude: 'runtime-or-cache' }
  }
  if (EXCLUDED_FILES.has(name)) {
    return { kind: 'business', exclude: 'credential-or-lock' }
  }
  if (EXCLUDED_SUFFIXES.some((suffix) => name.endsWith(suffix))) {
    return { kind: 'business', exclude: 'lock-runtime-or-authority-marker' }
  }
  if (ROTATING_ARTIFACTS.some((pattern) => pattern.test(name))) {
    return { kind: 'business', exclude: 'rotating-backup-or-export' }
  }
  for (const { suffix, kind } of SQLITE_SUFFIXES) {
    if (name.endsWith(suffix)) {
      return { kind }
    }
  }
  if (
    name === PROFILE_STATE_DATABASE_FILE_NAME ||
    name.endsWith('.sqlite') ||
    name.endsWith('.db')
  ) {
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
