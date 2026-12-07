import { userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import type { GongfengScope } from '../../shared/gongfeng/gongfeng-contracts'
import { GONGFENG_SITE } from '../../shared/gongfeng/gongfeng-remote'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import {
  buildWslCapturedLoginShellCommand,
  buildWslExecArgs
} from '../../shared/shell/wsl/wsl-login-shell-command'
import { listWslDistrosAsync } from '../wsl/discovery/distro-catalog'
import { resolveWslExecutablePathAsync } from '../wsl/execution/wsl-executable-path'
import { mergePersistedWindowsPathAsync } from '../pty/environment/windows-environment-path'
import { resolvePathEnvKey } from '../pty/environment/windows-path-segment-merge'
import type { ForgeProviderRepositoryContext } from '../source-control/forge-provider'
import {
  classifyGongfengFailure,
  GongfengCommandNotStartedError,
  GongfengError
} from './gongfeng-error'
import { gongfengCheckoutPaths, gongfengCheckoutStore } from './gongfeng-checkout-paths'
import { guardWslUncPathAccess } from '../wsl/filesystem/wsl-unc-access-gate'
import type { HostedReviewLocalGitOptions } from '../source-control/hosted-review-git-options'
import { selectNativeGongfengExecutable, selectWslGongfengExecutable } from './gongfeng-executable'

export function gongfengRepoScope(context: ForgeProviderRepositoryContext): GongfengScope {
  const options = context.localGitExecOptions
  if (context.executionHostId !== 'local' || options?.gongfengScope === 'unavailable') {
    throw new GongfengError('unsupported-scope')
  }
  const uncDistro = parseWslUncPath(context.repoPath)?.distro
  const distro = options?.gongfengScope?.distro ?? options?.wslDistro ?? uncDistro
  if (distro && uncDistro && distro.toLowerCase() !== uncDistro.toLowerCase()) {
    throw new GongfengError('unsupported-scope')
  }
  return distro ? { kind: 'wsl', distro } : { kind: 'native' }
}

async function output(spec: ProcessSpec): Promise<string> {
  const result = await runProcess({
    timeoutMs: 12_000,
    maxOutputBytes: 1024 * 1024,
    killOnOutputLimit: true,
    ...spec
  }).catch((error: unknown) => {
    if (
      error instanceof Error &&
      'syscall' in error &&
      typeof error.syscall === 'string' &&
      /^spawn(?: |$)/.test(error.syscall)
    ) {
      const tooLong = 'code' in error && (error.code === 'E2BIG' || error.code === 'ENAMETOOLONG')
      throw new GongfengCommandNotStartedError(tooLong ? 'invalid-input' : 'unavailable')
    }
    throw new GongfengError('unavailable')
  })
  if (result.outputTruncated) {
    throw new GongfengError('limit')
  }
  if (result.timedOut) {
    throw new GongfengError('timeout')
  }
  if (result.code !== 0) {
    throw classifyGongfengFailure(result.stderr)
  }
  return result.stdout
}

type GongfengRunner = { osUser: string; run: (args: string[]) => Promise<string> }

async function wslRunner(distro: string, roots: Set<string>): Promise<GongfengRunner> {
  if (process.platform !== 'win32' || !distro || distro.startsWith('-')) {
    throw new GongfengError('unsupported-scope')
  }
  const selectedDistro = (await listWslDistrosAsync()).find(
    (name) => name.toLowerCase() === distro.toLowerCase()
  )
  if (!selectedDistro) {
    throw new GongfengError('unsupported-scope')
  }
  const program = await resolveWslExecutablePathAsync()
  if (!isAbsolute(program)) {
    throw new GongfengError('unsupported-scope')
  }
  const launch = (argv: string[], user?: string) =>
    output({
      program,
      args: ['--cd', '/', ...buildWslExecArgs(selectedDistro, argv, { user })],
      env: { ...process.env, WSLENV: '', WSL_UTF8: '1' },
      cwd: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
    })
  // Only this constant discovery script runs in a login shell. CLI inputs always go through --exec.
  const probe = buildWslCapturedLoginShellCommand('printf "%s\\0%s" "$(/usr/bin/id -un)" "$PATH"')
  const payload = probe.readStdout(
    await launch(['/bin/sh', '-c', `PATH=/usr/bin:/bin:$PATH\n${probe.command}`])
  )
  const [osUser, searchPath, extra] = payload?.split('\0') ?? []
  if (!osUser || osUser.startsWith('-') || /[\s\0]/.test(osUser)) {
    throw new GongfengError('unsupported-scope')
  }
  if (extra !== undefined || searchPath === undefined) {
    throw new GongfengError('invalid-response')
  }
  const executable = await selectWslGongfengExecutable(selectedDistro, searchPath, roots, (argv) =>
    launch(argv, osUser)
  )
  return { osUser, run: (args) => launch([executable, ...args], osUser) }
}

export async function openGongfengCli(
  scope: GongfengScope,
  repoPath?: string,
  options?: HostedReviewLocalGitOptions
) {
  const deadline = Date.now() + 50_000
  const store = options?.[gongfengCheckoutStore]
  let runner: GongfengRunner
  if (scope.kind === 'wsl') {
    const distro = scope.distro
    const guest = options?.gongfengScope
    // Only the Gongfeng CLI enters this guest when a drive checkout delegates Git to Windows.
    const withAccess = <T>(act: () => Promise<T>) =>
      repoPath && guest && guest !== 'unavailable' && guest.wakeWslDistro !== undefined
        ? guardWslUncPathAccess(repoPath, act, { wake: guest.wakeWslDistro, wslDistro: distro })
        : act()
    const selected = await withAccess(async () =>
      wslRunner(distro, await gongfengCheckoutPaths(store, repoPath, distro))
    )
    runner = { osUser: selected.osUser, run: (args) => withAccess(() => selected.run(args)) }
  } else if (scope.kind === 'native') {
    const env = { ...process.env }
    if (process.platform === 'win32') {
      await mergePersistedWindowsPathAsync(env)
    }
    const program = await selectNativeGongfengExecutable(
      await gongfengCheckoutPaths(store, repoPath),
      env[resolvePathEnvKey(env, process.platform)] ?? ''
    )
    const cwd =
      process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32') : '/'
    runner = { osUser: userInfo().username, run: (args) => output({ program, args, cwd, env }) }
  } else {
    throw new GongfengError('unsupported-scope')
  }
  const version = /^gongfeng version (0\.(\d+)\.\d+)$/i.exec(
    (await runner.run(['--version'])).trim()
  )
  if (!version || Number(version[2]) < 5) {
    throw new GongfengError('cli-incompatible')
  }
  return {
    version: version[1],
    osUser: runner.osUser,
    async json(project: string | number | null, args: string[]): Promise<unknown> {
      if (Date.now() >= deadline) {
        throw new GongfengCommandNotStartedError('timeout')
      }
      const raw = await runner.run([
        '--base-url',
        GONGFENG_SITE,
        '--json',
        ...(project === null ? [] : ['--project-id', String(project)]),
        ...args
      ])
      try {
        return JSON.parse(raw)
      } catch {
        throw new GongfengError('invalid-response')
      }
    }
  }
}
