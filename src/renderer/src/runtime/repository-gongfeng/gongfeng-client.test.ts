import { afterEach, expect, it, vi } from 'vitest'
import { getGongfengStatus } from './gongfeng-client'
import { GONGFENG_RUNTIME_CAPABILITY } from '../../../../shared/gongfeng/gongfeng-contracts'
import { RUNTIME_PROTOCOL_VERSION } from '../../../../shared/remote-runtime/protocol/protocol-version'
import { replaceRuntimeEnvironmentRevisions } from '../rpc/environment-revisions/runtime-environment-revision'

afterEach(() => {
  replaceRuntimeEnvironmentRevisions([])
  vi.unstubAllGlobals()
})

it('preserves the paired account boundary across missing capabilities, lost transport and replacement', async () => {
  const environmentIds = ['legacy', 'old-protocol', 'offline', 'missing-cli', 'replaced']
  const registrations = environmentIds.map((id) => ({ id, createdAt: 1 }))
  replaceRuntimeEnvironmentRevisions(registrations)
  const success = {
    ok: true,
    value: { version: '0.5.0', osUser: 'desktop', username: 'desktop', accountId: 1 }
  }
  vi.stubGlobal('window', {
    api: {
      runtime: { call: async () => ({ ok: true, result: success }) },
      runtimeEnvironments: {
        call: async ({ selector, method }: { selector: string; method: string }) => {
          if (selector === 'offline') {
            throw new Error('Connection closed')
          }
          if (method === 'status.get') {
            return {
              ok: true,
              result: {
                runtimeId: selector,
                runtimeProtocolVersion: selector === 'old-protocol' ? 1 : RUNTIME_PROTOCOL_VERSION,
                capabilities: selector === 'legacy' ? [] : [GONGFENG_RUNTIME_CAPABILITY]
              }
            }
          }
          if (selector === 'replaced') {
            replaceRuntimeEnvironmentRevisions(
              registrations.map((row) => (row.id === selector ? { ...row, createdAt: 2 } : row))
            )
            return { ok: true, result: success }
          }
          return { ok: true, result: { ok: false, error: 'cli-missing' } }
        }
      }
    }
  })
  const status = (environmentId: string) =>
    getGongfengStatus({ kind: 'environment', environmentId }, { kind: 'native' })
  expect(await status('legacy')).toEqual({ ok: false, error: 'unsupported-runtime' })
  expect(await status('old-protocol')).toEqual({ ok: false, error: 'unsupported-runtime' })
  expect(await status('offline')).toEqual({ ok: false, error: 'disconnected' })
  expect(await status('missing-cli')).toEqual({ ok: false, error: 'cli-missing' })
  expect(await status('replaced')).toEqual({ ok: false, error: 'disconnected' })
})
