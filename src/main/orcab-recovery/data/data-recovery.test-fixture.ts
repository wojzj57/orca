import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import { profileStateDatabaseFile } from '../../../shared/orca-profiles/profile-state-storage-paths'
import { createRecoveryAdapter } from './index'
import type { FreeSpace, RecoveryFs } from './types'

export type RecoveryTestScene = {
  root: string
  userDataPath: string
  orcaHome: string
  recoveryRoot: string
  attachmentRoot: string
  fs: RecoveryFs
  freeSpace: FreeSpace
  setFreeBytes(bytes: number): void
  writeUserData(relativePath: string, content: string): void
  writeOrcaHome(relativePath: string, content: string): void
  writeAttachment(relativePath: string, content: string): void
  readUserData(relativePath: string): string
  cleanup(): void
}

/** Temporary, isolated data scene with a real WAL-mode SQLite profile database. */
export function createRecoveryTestScene(): RecoveryTestScene {
  const root = mkdtempSync(join(tmpdir(), 'orcab-data-test-'))
  const userDataPath = join(root, 'userData')
  const orcaHome = join(root, 'orcaHome')
  const recoveryRoot = join(root, 'recovery')
  const attachmentRoot = join(root, 'attachments')
  for (const directory of [userDataPath, orcaHome, recoveryRoot, attachmentRoot]) {
    mkdirSync(directory, { recursive: true })
  }
  const adapter = createRecoveryAdapter()
  let freeBytes = 1 << 30
  const put = (base: string, relativePath: string, content: string): void => {
    const path = join(base, relativePath)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
  }
  return {
    root,
    userDataPath,
    orcaHome,
    recoveryRoot,
    attachmentRoot,
    fs: adapter.fs,
    freeSpace: {
      availableBytes: async () => freeBytes
    },
    setFreeBytes: (bytes) => {
      freeBytes = bytes
    },
    writeUserData: (relativePath, content) => put(userDataPath, relativePath, content),
    writeOrcaHome: (relativePath, content) => put(orcaHome, relativePath, content),
    writeAttachment: (relativePath, content) => put(attachmentRoot, relativePath, content),
    readUserData: (relativePath) => readFileSync(join(userDataPath, relativePath), 'utf8'),
    cleanup: () => rmSync(root, { recursive: true, force: true })
  }
}

/** Build the real profile-state schema, leave WAL content uncheckpointed, and keep the connection. */
export function seedProfileDatabase(scene: RecoveryTestScene): {
  db: ReturnType<typeof openProfileStateDatabase>['db']
  close(): void
} {
  const profileDirectory = join(scene.userDataPath, 'profiles', 'profile-a')
  mkdirSync(profileDirectory, { recursive: true })
  const databasePath = profileStateDatabaseFile(profileDirectory)
  const { db } = openProfileStateDatabase(databasePath, 'profile-a')
  importProfileStateJson(
    db,
    JSON.stringify({ chat: { message: 'before-switch' }, bot: { state: 'idle' } })
  )
  writeFileSync(
    join(scene.userDataPath, 'orca-profile-index.json'),
    JSON.stringify({
      schemaVersion: 1,
      activeProfileId: 'profile-a',
      profiles: [
        {
          id: 'profile-a',
          name: 'Test',
          avatar: { kind: 'initials', initials: 'T', color: 'neutral' },
          kind: 'local',
          createdAt: 1,
          updatedAt: 1,
          lastOpenedAt: 1
        }
      ]
    })
  )
  return { db, close: () => db.close() }
}
