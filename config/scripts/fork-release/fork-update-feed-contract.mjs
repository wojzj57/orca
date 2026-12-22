// Pure validation of the packaged app-update.yml that electron-builder actually emits.

import { parse } from 'yaml'

export const FORK_INERT_FEED_URL = 'https://127.0.0.1/fork-updates-disabled/'
export const FORK_OFFICIAL_UPDATER_CACHE = 'orca-updater'

function fail(message) {
  throw new Error(message)
}

/**
 * The fork's inert feed must never point at a public release source. The cache directory
 * name is a builder default here; cache isolation is enforced by the client's native read path.
 */
export function assertForkUpdateFeed(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    fail('Packaged app-update.yml is empty.')
  }
  let feed
  try {
    feed = parse(text)
  } catch {
    fail('Packaged app-update.yml is not valid YAML.')
  }
  if (!feed || typeof feed !== 'object' || Array.isArray(feed)) {
    fail('Packaged app-update.yml must be a YAML mapping.')
  }
  if (feed.provider !== 'generic' || feed.url !== FORK_INERT_FEED_URL) {
    fail('Packaged app-update.yml must be an inert local-only generic feed.')
  }
  if (typeof feed.url === 'string' && /stablyai|github\.com|releases\/latest/i.test(feed.url)) {
    fail('Packaged app-update.yml still references a public release feed.')
  }
  for (const key of ['owner', 'repo', 'releaseType']) {
    if (feed[key] != null) {
      fail(`Packaged app-update.yml must not carry a GitHub ${key}.`)
    }
  }
  if (feed.updaterCacheDirName != null && typeof feed.updaterCacheDirName !== 'string') {
    fail('Packaged app-update.yml has an invalid updaterCacheDirName.')
  }
  return feed
}
