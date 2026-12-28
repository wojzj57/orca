import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, readlink, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { hasErrorCode, isFileMissing } from '../../../shared/errors/errno-code'
import { renameFileWithWindowsRetryAsync } from '../../../shared/file-write/windows-retry-file-operations'
import type { RecoveryClock, RecoveryFs } from './types'

/** Real-host adapter: all destinations come from the caller's owned roots. */
export function createLocalRecoveryFs(): RecoveryFs {
  return {
    async lstat(path) {
      try {
        const info = await lstat(path)
        return {
          isFile: () => info.isFile(),
          isDirectory: () => info.isDirectory(),
          isSymbolicLink: () => info.isSymbolicLink(),
          size: info.size,
          mtimeMs: info.mtimeMs
        }
      } catch (error) {
        if (isMissing(error)) {
          return null
        }
        throw error
      }
    },
    readFile: (path) => readFile(path),
    readdir: (path) =>
      readdir(path).catch((error: unknown) => {
        if (isMissing(error)) {
          return []
        }
        throw error
      }),
    readlink: (path) => readlink(path),
    async writeNew(path, bytes) {
      await mkdir(dirname(path), { recursive: true })
      try {
        await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
        return true
      } catch (error) {
        if (error instanceof Error && hasErrorCode(error, 'EEXIST')) {
          return false
        }
        throw error
      }
    },
    async replace(path, bytes) {
      const staged = `${path}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
      await writeFile(staged, bytes, { flag: 'wx', mode: 0o600 })
      try {
        await this.publish?.(staged, path)
      } finally {
        await rm(staged, { force: true }).catch(() => {})
      }
    },
    async publish(stagingPath, finalPath) {
      await mkdir(dirname(finalPath), { recursive: true })
      try {
        if (await renameFileWithWindowsRetryAsync(stagingPath, finalPath)) {
          return
        }
      } catch (error) {
        if (!(error instanceof Error && hasErrorCode(error, 'EEXIST'))) {
          throw error
        }
      }
      const staged = await readFile(stagingPath)
      const existing = await readFile(finalPath).catch((error: unknown) => {
        if (isMissing(error)) {
          return null
        }
        throw error
      })
      if (existing === null || !staged.equals(existing)) {
        throw new Error('Recovery publication collided with different content')
      }
      await rm(stagingPath, { force: true })
    },
    mkdirp: (path) => mkdir(path, { recursive: true }).then(() => {}),
    remove: (path) => rm(path, { force: true })
  }
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function isMissing(error: unknown): boolean {
  return error instanceof Error && isFileMissing(error)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Strictly relative, single-segment-safe paths; manifest entries never become destinations. */
export function assertSafeRelativePath(relativePath: string): void {
  if (
    relativePath.length === 0 ||
    relativePath.startsWith('/') ||
    relativePath.startsWith('\\') ||
    relativePath.includes('\0') ||
    /^[A-Za-z]:/.test(relativePath) ||
    relativePath.split(/[\\/]/).some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new Error(`Unsafe recovery relative path: ${relativePath}`)
  }
}

export function safeChild(root: string, relativePath: string): string {
  assertSafeRelativePath(relativePath)
  return join(root, relativePath)
}

export function defaultClock(): RecoveryClock {
  return {
    now: () => Date.now(),
    randomId: randomUUID
  }
}

export function clockOf(input: { clock?: RecoveryClock }): RecoveryClock {
  return input.clock ?? defaultClock()
}
