import { mkdir, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { runCnbProcess } from './cnb-process'
import { listLocalCommandPaths } from '../../ipc/command-path/command-path-resolver'
import type { CnbErrorCode } from '../../../shared/cnb/identity/cnb-error-codes'
import { buildCnbChildEnv } from './cnb-native-child-env'

const CREDENTIAL_INPUT = 'protocol=https\nhost=cnb.cool\npath=orca/session.git\n\n'
const GIT_CONFIG =
  '[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = https://cnb.cool/orca/session.git\n'

type CnbSessionFailure = 'missing-git' | 'login-required' | 'cancelled' | 'timeout' | 'output-limit'

export function cnbSessionFailureCode(status: CnbSessionFailure): CnbErrorCode {
  switch (status) {
    case 'missing-git':
      return 'cnb_cli_unreachable'
    case 'cancelled':
      return 'cnb_cancelled'
    case 'timeout':
      return 'cnb_timeout'
    case 'output-limit':
      return 'cnb_output_limit'
    case 'login-required':
      return 'cnb_login_required'
  }
}

async function gitHelperPath(): Promise<string | null> {
  const candidates = await listLocalCommandPaths('git')
  const checkout = resolve(process.cwd()).toLowerCase()
  for (const candidate of candidates) {
    if (
      !isAbsolute(candidate) ||
      (process.platform === 'win32' && !candidate.toLowerCase().endsWith('.exe'))
    ) {
      continue
    }
    try {
      const path = await realpath(candidate)
      const normalized = resolve(path).toLowerCase()
      if (
        normalized === checkout ||
        normalized.startsWith(`${checkout}${sep}`) ||
        normalized.includes(`${sep}worktrees${sep}`) ||
        !(await stat(path)).isFile()
      ) {
        continue
      }
      return dirname(path)
    } catch {
      // A stale PATH candidate cannot participate in credential lookup.
    }
  }
  return null
}

/** Ask the verified CLI for the exact cnb.cool credential; never read its login file. */
export async function readCnbCliSessionToken(options: {
  executablePath: string
  runDirectory: string
  homeDirectory: string
  platform: NodeJS.Platform
  signal?: AbortSignal
  timeoutMs: number
}): Promise<{ status: 'ready'; token: string } | { status: CnbSessionFailure }> {
  const gitDirectory = await gitHelperPath()
  if (!gitDirectory) {
    return { status: 'missing-git' }
  }
  const gitMetadata = join(options.runDirectory, '.git')
  await mkdir(gitMetadata, { mode: 0o700 })
  await mkdir(join(gitMetadata, 'objects'), { mode: 0o700 })
  await mkdir(join(gitMetadata, 'refs'), { mode: 0o700 })
  await writeFile(join(gitMetadata, 'config'), GIT_CONFIG, { mode: 0o600 })
  await writeFile(join(gitMetadata, 'HEAD'), 'ref: refs/heads/main\n', { mode: 0o600 })
  const env = buildCnbChildEnv(options)
  env.PATH = `${gitDirectory}${options.platform === 'win32' ? ';' : ':'}${env.PATH}`
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_CONFIG_GLOBAL = join(options.runDirectory, 'empty-global-git-config')
  const result = await runCnbProcess({
    program: options.executablePath,
    args: ['git-credential', 'get'],
    cwd: options.runDirectory,
    env,
    input: CREDENTIAL_INPUT,
    timeoutMs: Math.min(10_000, options.timeoutMs),
    maxOutputBytes: 16 * 1024,
    killOnOutputLimit: true,
    signal: options.signal
  })
  if (options.signal?.aborted) {
    return { status: 'cancelled' }
  }
  if (result.timedOut) {
    return { status: 'timeout' }
  }
  if (result.outputTruncated) {
    return { status: 'output-limit' }
  }
  if (result.code !== 0) {
    return { status: 'login-required' }
  }
  const lines = result.stdout.trimEnd().split(/\r?\n/)
  const password = lines.find((line) => line.startsWith('password='))?.slice('password='.length)
  return password && !/[\r\n\0]/.test(password)
    ? { status: 'ready', token: password }
    : { status: 'login-required' }
}
