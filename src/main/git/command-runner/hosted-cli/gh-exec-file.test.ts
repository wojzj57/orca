import { expect, it, vi } from 'vitest'
import type * as WslCommandResolution from '../host-routing/wsl-command-resolution'
import { ghExecFileAsync } from './gh-exec-file'

vi.mock('../host-routing/wsl-command-resolution', async (importOriginal) => ({
  ...(await importOriginal<typeof WslCommandResolution>()),
  resolveCommand: () => ({
    binary: process.execPath,
    args: [
      '-e',
      `const label = Object.entries(process.env).find(([key]) => key === 'orcaFixtureLabel')?.[1]
      const json = JSON.stringify([{ number: 42, title: '\\x1b[31mExample', label }])
      const color = process.env.CLICOLOR_FORCE === '1' || process.env.FORCE_COLOR === '1' ||
        Boolean(process.env.GH_FORCE_TTY)
      process.stdout.write(color ? '\\x1b[1;38m' + json + '\\x1b[0m' : json)`
    ],
    wsl: null
  }),
  resolveCommandAsync: async () => ({
    binary: process.execPath,
    args: [
      '-e',
      `const label = Object.entries(process.env).find(([key]) => key === 'orcaFixtureLabel')?.[1]
      const json = JSON.stringify([{ number: 42, title: '\\x1b[31mExample', label }])
      const color = process.env.CLICOLOR_FORCE === '1' || process.env.FORCE_COLOR === '1' ||
        Boolean(process.env.GH_FORCE_TTY)
      process.stdout.write(color ? '\\x1b[1;38m' + json + '\\x1b[0m' : json)`
    ],
    wsl: null
  })
}))

it('keeps captured GitHub JSON parseable when the parent forces terminal output', async () => {
  const { stdout } = await ghExecFileAsync(['api', 'search/issues'], {
    env: {
      ...process.env,
      CLICOLOR_FORCE: '1',
      FORCE_COLOR: '1',
      GH_FORCE_TTY: '100',
      orcaFixtureLabel: 'example-label'
    }
  })
  expect(JSON.parse(stdout)).toEqual([
    { number: 42, title: '\x1b[31mExample', label: 'example-label' }
  ])
})
