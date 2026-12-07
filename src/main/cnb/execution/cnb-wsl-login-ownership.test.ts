import { createHash } from 'node:crypto'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type * as ProcessHost from '@orca/process-host'
import { expect, it, vi } from 'vitest'
import { CNB_CLI_ARTIFACTS } from '../../../shared/cnb/contracts/cnb-cli-contract'
import { runWslCnbLoginProcess } from './cnb-wsl-execution'

const guest = vi.hoisted(() => ({
  home: '',
  distro: process.env.ORCA_CNB_TEST_WSL_DISTRO,
  pending: Promise.resolve()
}))

vi.mock('@orca/process-host', async (importOriginal) => {
  const host = await importOriginal<typeof ProcessHost>()
  const runProcess: typeof host.runProcess = async (spec) => {
    const program = '/usr/bin/env'
    const guestArgs = [
      `HOME=${guest.home}`,
      ...(spec.args?.slice(spec.args.indexOf('--exec') + 1) ?? [])
    ]
    const launch = host.runProcess({
      ...spec,
      ...(guest.distro
        ? { args: ['-d', guest.distro, '--exec', program, ...guestArgs] }
        : { program, args: guestArgs, cwd: guest.home, env: { PATH: '/usr/bin:/bin' } }),
      timeoutMs: 25_000,
      signal: undefined,
      terminationBarrier: undefined
    })
    if (!spec.signal) {
      return launch
    }
    guest.pending = launch.then(() => {})
    // Simulate the launcher returning from a cancel without proof the guest has exited.
    const closed = Promise.withResolvers<Awaited<ReturnType<typeof host.runProcess>>>()
    spec.signal.addEventListener('abort', () =>
      closed.resolve({ code: null, signal: null, stdout: '', stderr: '', timedOut: false })
    )
    return Promise.race([launch, closed.promise])
  }
  return { ...host, runProcess }
})

it.skipIf(process.platform !== 'linux' && !guest.distro)(
  'serializes WSL sign-in after an unverified stop and releases on guest exit',
  async () => {
    const guestTmp = guest.distro ? `\\\\wsl.localhost\\${guest.distro}\\var\\tmp` : tmpdir()
    const home = await mkdtemp(join(guestTmp, 'orca-cnb-wsl-login-'))
    guest.home = guest.distro ? `/var/tmp/${basename(home)}` : home
    const executablePath = `${guest.home}/cnb`
    const executable = [
      '#!/bin/sh',
      'set -eu',
      'if /bin/mkdir "$HOME/entered" 2>/dev/null; then',
      '  while [ ! -f "$HOME/release" ]; do /bin/sleep 0.01; done',
      'fi',
      'printf "finished\\n"'
    ].join('\n')
    const identity = {
      executablePath,
      signature: 'fixture',
      sha256: createHash('sha256').update(executable).digest('hex'),
      artifact: CNB_CLI_ARTIFACTS[1],
      location: { kind: 'wsl' as const, distro: guest.distro ?? 'Ubuntu' }
    }
    const stop = new AbortController()
    try {
      await writeFile(join(home, 'cnb'), executable)
      const first = runWslCnbLoginProcess({ identity, signal: stop.signal })
      await Promise.race([
        vi.waitFor(() => access(join(home, 'entered')), { timeout: 20_000 }),
        first.then(({ result }) => {
          throw new Error(`Guest login did not start (code ${result.code}): ${result.stderr}`)
        })
      ])
      stop.abort()
      await expect(first).resolves.toMatchObject({ guestStopUnverified: true })
      await expect(runWslCnbLoginProcess({ identity })).resolves.toMatchObject({
        stageError: 'login-in-progress',
        result: { stdout: '' }
      })
      await writeFile(join(home, 'release'), '')
      await guest.pending
      await expect(runWslCnbLoginProcess({ identity })).resolves.toMatchObject({
        result: { code: 0, stdout: 'finished\n' }
      })

      const wrongUser = {
        ...identity,
        location: { ...identity.location, expectedUid: '4294967295' }
      }
      await expect(runWslCnbLoginProcess({ identity: wrongUser })).resolves.toMatchObject({
        stageError: 'identity-changed',
        result: { stdout: '' }
      })
    } finally {
      await writeFile(join(home, 'release'), '')
      await guest.pending
      await rm(home, { recursive: true, force: true })
    }
  },
  35_000
)
