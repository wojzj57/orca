import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import {
  FORK_INERT_FEED_URL,
  FORK_OFFICIAL_UPDATER_CACHE,
  assertForkUpdateFeed
} from './fork-update-feed-contract.mjs'

const REAL_BUILDER_FEED = {
  provider: 'generic',
  url: FORK_INERT_FEED_URL,
  channel: 'b1',
  updaterCacheDirName: FORK_OFFICIAL_UPDATER_CACHE
}

describe('packaged fork app-update.yml', () => {
  it('accepts the real builder output including its default cache name', () => {
    const text = stringify(REAL_BUILDER_FEED)
    expect(text).toContain('updaterCacheDirName: orca-updater')
    expect(assertForkUpdateFeed(text)).toEqual(REAL_BUILDER_FEED)
  })
  it('rejects an upstream GitHub feed, owner/repo/releaseType and a non-inert URL', () => {
    for (const feed of [
      { ...REAL_BUILDER_FEED, provider: 'github' },
      { ...REAL_BUILDER_FEED, url: 'https://github.com/wojzj57/orca/releases/download' },
      { ...REAL_BUILDER_FEED, owner: 'stablyai', repo: 'orca' },
      { ...REAL_BUILDER_FEED, releaseType: 'draft' },
      { provider: 'generic', url: 'https://github.com/stablyai/orca' }
    ]) {
      expect(() => assertForkUpdateFeed(stringify(feed))).toThrow()
    }
  })
  it('rejects empty, malformed or wrong-type feed content while keeping the builder default safe', () => {
    for (const text of ['', '  ', ':::', '[]', 'provider: generic\n']) {
      expect(() => assertForkUpdateFeed(text)).toThrow()
    }
    expect(() =>
      assertForkUpdateFeed(stringify({ ...REAL_BUILDER_FEED, updaterCacheDirName: 42 }))
    ).toThrow(/invalid updaterCacheDirName/)
    for (const cache of ['orca-updater', 'orca-fork-updater', undefined]) {
      expect(() =>
        assertForkUpdateFeed(stringify({ ...REAL_BUILDER_FEED, updaterCacheDirName: cache }))
      ).not.toThrow()
    }
  })
})
