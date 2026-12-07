import { beforeEach, expect, it, vi } from 'vitest'
import { CNB_CLI_ARTIFACTS } from '../../../shared/cnb/contracts/cnb-cli-contract'
import { runCnbPlatformRead } from './cnb-platform-commands'
import type * as WslExecution from './cnb-wsl-execution'

const guest = vi.hoisted(() => ({ uid: '1000', platformReads: 0 }))

vi.mock('../../wsl/execution/wsl-runner', () => ({
  runWslProcess: async ({ args }: { args: string[] }) => {
    const [, , probe, expectedUid] = args
    const result = { environmentResolved: true, code: 0, timedOut: false, outputTruncated: false }
    if (args.length === 3) {
      return { ...result, stdout: `${guest.uid}\nuser-${guest.uid}\n`, stderr: '' }
    }
    if (expectedUid && expectedUid !== guest.uid) {
      return { ...result, code: 125, stdout: '', stderr: '__ORCA_CNB_UID_MISMATCH__' }
    }
    const stdout =
      probe === 'orca-cnb-discovery'
        ? '__ORCA_CNB_ARCH__x64\n/usr/bin/cnb\n'
        : `${CNB_CLI_ARTIFACTS[1].sha256}\n1:1:1:1:1\n`
    return { ...result, stdout, stderr: '' }
  }
}))

vi.mock('./cnb-wsl-execution', async (importOriginal) => {
  const actual = await importOriginal<typeof WslExecution>()
  const runWslCnbProcess: typeof actual.runWslCnbProcess = async ({ identity, argv }) => {
    const result = { code: 0, signal: null, stdout: '', stderr: '', timedOut: false }
    if (identity.location?.expectedUid && identity.location.expectedUid !== guest.uid) {
      return {
        result: { ...result, code: 125 },
        guestStopUnverified: false,
        stageError: 'identity-changed'
      }
    }
    const readAs = guest.uid
    guest.platformReads += 1
    guest.uid = '1001'
    const record = {
      number: guest.platformReads === 1 ? 12 : 10,
      title: `Owned by ${readAs}`,
      state: 'closed',
      is_merged: true
    }
    const payload = argv.includes('get-pull')
      ? { status: 200, data: record }
      : {
          status: 200,
          page: guest.platformReads,
          pageSize: 2,
          total: 4,
          data: [record, { ...record, number: record.number - 1, is_merged: false }]
        }
    return {
      result: { ...result, stdout: JSON.stringify(payload) },
      guestStopUnverified: false
    }
  }
  return { ...actual, runWslCnbProcess }
})

const repository = { host: 'cnb.cool', path: 'org/team/repo' } as const
const location = { kind: 'wsl', distro: 'Ubuntu' } as const

beforeEach(() => {
  guest.uid = '1000'
  guest.platformReads = 0
})

it('ends a paginated platform read before a new default user queries the shared CLI', async () => {
  await expect(
    runCnbPlatformRead({
      operation: 'list-pulls',
      params: { operation: 'list-pulls', repository, state: 'merged', pageSize: 1 },
      location
    })
  ).resolves.toEqual({ ok: false, code: 'cnb_scope_identity_changed' })
  expect(guest.platformReads).toBe(1)
})

it('discards a completed platform read after the default user changes', async () => {
  await expect(
    runCnbPlatformRead({
      operation: 'get-pull',
      params: { operation: 'get-pull', repository, number: '12' },
      location
    })
  ).resolves.toEqual({ ok: false, code: 'cnb_scope_identity_changed' })
})
