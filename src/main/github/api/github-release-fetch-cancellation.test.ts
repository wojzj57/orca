import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MainHttpClient } from '../../network/http-client'
import {
  _resetGitHubReleaseFetchCache,
  fetchGitHubPublicApiJson,
  registerGitHubReleaseApiAuthHooks
} from './github-release-fetch'

const url = 'https://example.invalid/releases'
const fetch = vi.fn<MainHttpClient['fetch']>()
const resolveToken = vi.fn(async () => ({ token: 'synthetic', rateLimitScope: 'fixture' }))
vi.mock('../../network/http-client', () => ({ getMainHttpClient: () => ({ fetch }) }))

beforeEach(() => {
  fetch.mockReset().mockImplementation(async () => Response.json([]))
  registerGitHubReleaseApiAuthHooks({ resolveToken, rejectToken: vi.fn(), noteCoreSpend: vi.fn() })
})
afterEach(_resetGitHubReleaseFetchCache)

it('does not dispatch after cancellation during credential resolution', async () => {
  const token = Promise.withResolvers<Awaited<ReturnType<typeof resolveToken>>>()
  resolveToken.mockReturnValueOnce(token.promise)
  const controller = new AbortController()
  const result = fetchGitHubPublicApiJson(url, { signal: controller.signal })
  controller.abort()
  token.resolve({ token: 'synthetic', rateLimitScope: 'fixture' })
  await expect(result).rejects.toBe(controller.signal.reason)
  expect(fetch).not.toHaveBeenCalled()
})

it.each([401, 403, 429])('cancels the public retry while processing HTTP %i', async (status) => {
  const waiting = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const response = new Response('forbidden', {
    status,
    headers: status === 429 ? { 'x-ratelimit-remaining': '0' } : {}
  })
  if (status === 403) {
    vi.spyOn(response, 'text').mockImplementation(async () => {
      waiting.resolve()
      await resume.promise
      return 'forbidden'
    })
  } else {
    vi.spyOn(response.body!, 'cancel').mockImplementation(() => {
      waiting.resolve()
      return resume.promise
    })
  }
  fetch.mockResolvedValueOnce(response)
  const controller = new AbortController()
  const result = fetchGitHubPublicApiJson(url, { signal: controller.signal })
  await waiting.promise
  controller.abort()
  resume.resolve()
  await expect(result).rejects.toBe(controller.signal.reason)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('rechecks cancellation after the HTTP adapter waits for the proxy', async () => {
  const controller = new AbortController()
  const reason = new Error('cancelled while waiting for proxy')
  fetch.mockImplementationOnce(async (_url, init) => {
    controller.abort(reason)
    init?.beforeSend?.()
    throw new Error('unexpected transport dispatch')
  })
  await expect(fetchGitHubPublicApiJson(url, { signal: controller.signal })).rejects.toBe(reason)
})

it.each([401, 403, 429])(
  'preserves HTTP %i fallback with a live or omitted signal',
  async (status) => {
    for (const signal of [new AbortController().signal, undefined]) {
      fetch.mockResolvedValueOnce(
        new Response('', {
          status,
          headers: status === 429 ? { 'x-ratelimit-remaining': '0' } : {}
        })
      )
      await expect(fetchGitHubPublicApiJson(url, { signal })).resolves.toEqual([])
      expect(fetch.mock.calls.at(-1)?.[1]?.headers).not.toHaveProperty('Authorization')
    }
    expect(fetch).toHaveBeenCalledTimes(4)
  }
)
