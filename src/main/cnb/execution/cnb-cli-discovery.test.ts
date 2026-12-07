import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, posix as posixPath, win32 as win32Path } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { cnbCliInstallCandidates, selectCnbCliCandidatePaths } from './cnb-cli-discovery'

it('finds a managed install in the daemon profile while excluding cwd PATH candidates', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'orca-cnb-daemon-profile-'))
  const home = join(profile, 'home')
  const installDir = join(home, '.orca', 'cnb', '1.25.0')
  const managedCli = join(installDir, 'cnb-linux-x64')
  const shadowCli = join(profile, process.platform === 'win32' ? 'cnb.exe' : 'cnb')
  try {
    await mkdir(installDir, { recursive: true })
    await writeFile(managedCli, 'managed install candidate')
    await writeFile(shadowCli, 'untrusted cwd candidate', { mode: 0o755 })
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    vi.stubEnv('PATH', profile)
    vi.spyOn(process, 'cwd').mockReturnValue(profile)

    await expect(cnbCliInstallCandidates('linux', 'x64')).resolves.toEqual([managedCli])
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await rm(profile, { recursive: true, force: true })
  }
})

// One invariant (path-resolution / security boundary): a system-level preinstalled CLI on
// PATH must stay discoverable; only relative, cwd-local, and worktree-checkout paths are
// excluded. Fixtures use the host's own path dialect (drive letters on Windows, rooted
// paths on POSIX) so the same invariant genuinely runs on both platforms without a skip:
// hardcoded Windows drive strings would be non-absolute on the Linux CI runner.
function pathApiForPlatform(platform: NodeJS.Platform) {
  return platform === 'win32' ? win32Path : posixPath
}

describe('selectCnbCliCandidatePaths', () => {
  it('keeps absolute system-level installs and rejects only relative / cwd / worktree paths', () => {
    const path = pathApiForPlatform(process.platform)
    const root = process.platform === 'win32' ? 'D:' : '/'
    const cwd = path.join(root, 'Arca', 'orca', 'worktrees', 'orca', 'checkout')
    const systemPaths =
      process.platform === 'win32'
        ? [
            win32Path.join('C:', 'Program Files', 'cnb', 'cnb.exe'),
            win32Path.join('C:', 'Users', 'dev', 'AppData', 'Local', 'Programs', 'cnb', 'cnb.exe'),
            win32Path.join('D:', 'tools', 'cnb', 'cnb.exe')
          ]
        : [
            posixPath.join('/', 'usr', 'local', 'bin', 'cnb'),
            posixPath.join('/', 'opt', 'cnb', 'cnb'),
            posixPath.join('/', 'home', 'dev', '.local', 'bin', 'cnb')
          ]
    const rejected = [
      'cnb',
      './cnb',
      path.join(cwd, 'cnb.exe'),
      path.join(root, 'Arca', 'orca', 'worktrees', 'orca', 'checkout', 'worktrees', 'child', 'cnb')
    ]
    const selected = selectCnbCliCandidatePaths([...rejected, ...systemPaths], cwd)
    expect(selected).toEqual(systemPaths)
    expect(selected.every(isAbsolute)).toBe(true)
    for (const candidate of rejected) {
      expect(selected.includes(candidate)).toBe(false)
    }
  })

  // POSIX-rooted strings are absolute under both win32 and posix isAbsolute, so this case
  // genuinely executes on the Linux unit-test runner as well as on Windows.
  it('keeps POSIX-rooted system installs on every host', () => {
    const cwd = posixPath.join('/', 'home', 'dev', 'Arca', 'orca', 'worktrees', 'orca', 'checkout')
    const systemPaths = [
      posixPath.join('/', 'usr', 'local', 'bin', 'cnb'),
      posixPath.join('/', 'opt', 'cnb', 'cnb'),
      posixPath.join('/', 'home', 'dev', '.local', 'bin', 'cnb')
    ]
    const rejected = [
      'cnb',
      './cnb',
      posixPath.join(cwd, 'cnb.exe'),
      posixPath.join(cwd, 'worktrees', 'child', 'cnb')
    ]
    const selected = selectCnbCliCandidatePaths([...rejected, ...systemPaths], cwd)
    expect(selected).toEqual(systemPaths)
    expect(selected.every(isAbsolute)).toBe(true)
    for (const candidate of rejected) {
      expect(selected.includes(candidate)).toBe(false)
    }
  })
})
