import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../../worker-threads/worker-thread-entry-path'

// The CLI preserves source directories, while the desktop and server bundle worker entries together.
export function profileStateBackupEntryPath(moduleDir = __dirname): string {
  return resolveWorkerThreadEntryPath(
    currentWorkerEntryLayout(moduleDir),
    'profile-state-backup-worker-entry.js'
  )
}
