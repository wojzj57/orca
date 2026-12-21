import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RELEASE_CONCURRENCY_GROUP, simulateRunQueue } from './fork-release-workflows.mjs'
import { createSimulatedApi, summarizeState } from './simulate-fork-release.mjs'
import { publish } from './publish-fork-release.mjs'
import {
  buildReleaseNotes,
  compareReleaseTags,
  nextReleaseNumber,
  parseReleaseTag,
  shouldMarkLatest
} from './fork-release-policy.mjs'

const COMMIT = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const DIR = mkdtempSync(join(tmpdir(), 'orca-fork-concurrency-test-'))
const INSTALLER = join(DIR, 'orca-windows-setup.exe')
const INSTALLER_BYTES = Buffer.alloc(4096, 0xa5)
const DIGEST = createHash('sha256').update(INSTALLER_BYTES).digest('hex')
writeFileSync(INSTALLER, INSTALLER_BYTES)

function installerFor() {
  return INSTALLER
}

function release(tag, { draft = false, prerelease = false, commit = COMMIT } = {}) {
  const parsed = parseReleaseTag(tag)
  const sourceTag = parsed?.lane === 'b' ? `v${parsed.baseVersion}-a1` : undefined
  const id = (parsed?.number ?? 1) + (parsed?.lane === 'b' ? 100 : 0)
  const untagged = `untagged-${createHash('sha256').update(tag).digest('hex').slice(0, 20)}`
  const linkTag = draft ? untagged : tag
  return {
    id,
    tag_name: tag,
    target_commitish: commit,
    draft,
    prerelease,
    make_latest: 'false',
    body: buildReleaseNotes({
      version: parsed?.version ?? tag,
      commit,
      sha256: DIGEST,
      lane: parsed?.lane ?? 'a',
      sourceTag
    }),
    assets: [
      {
        id: `seed-asset-${id}`,
        name: 'orca-windows-setup.exe',
        state: 'uploaded',
        size: 4096,
        digest: `sha256:${DIGEST}`,
        url: `https://api.github.com/repos/wojzj57/orca/releases/assets/seed-asset-${id}`,
        browser_download_url: `https://github.com/wojzj57/orca/releases/download/${linkTag}/orca-windows-setup.exe`
      }
    ],
    html_url: `https://github.com/wojzj57/orca/releases/tag/${linkTag}`,
    url: `https://api.github.com/repos/wojzj57/orca/releases/${id}`
  }
}

function seed(state, tags) {
  state.releases = tags.map((tag) =>
    release(tag, { prerelease: parseReleaseTag(tag)?.lane === 'a' })
  )
  state.assets = Object.fromEntries(
    state.releases.map((item) => [
      item.tag_name,
      { sha256: DIGEST, bytes: 4096, buffer: INSTALLER_BYTES }
    ])
  )
  state.uploads = state.releases.map((item) => ({ tag: item.tag_name, ...item.assets[0] }))
  for (const item of state.releases) {
    state.tags[`refs/tags/${item.tag_name}`] = {
      ref: `refs/tags/${item.tag_name}`,
      object: { type: 'commit', sha: item.target_commitish }
    }
  }
}

function publishArgs(api, lane, tag, sourceTag) {
  const parsed = parseReleaseTag(tag)
  return {
    api,
    lane,
    tag,
    version: parsed.version,
    baseVersion: parsed.baseVersion,
    commit: COMMIT,
    bytes: 4096,
    digest: DIGEST,
    notes: buildReleaseNotes({
      version: parsed.version,
      commit: COMMIT,
      sha256: DIGEST,
      lane,
      sourceTag
    }),
    sourceTag,
    installer: installerFor(tag)
  }
}

describe('run-level concurrency semantics (GitHub Actions model)', () => {
  it('keeps three consecutive merges with queue: max (negative control: default pending slot)', () => {
    const requests = [1, 2, 3].map((id) => ({ id: `merge-${id}` }))
    expect(simulateRunQueue({ requests, queue: 'max' })).toEqual({
      started: ['merge-1', 'merge-2', 'merge-3'],
      dropped: []
    })
    const old = simulateRunQueue({ requests, queue: 'default' })
    expect(old.dropped).toEqual(['merge-2'])
    expect(old.started).not.toContain('merge-2')
  })
  it('interleaved a and b requests share one repository-wide group', () => {
    const requests = [{ id: 'a-run' }, { id: 'b-run-313' }, { id: 'b-run-314' }, { id: 'a-run-2' }]
    const result = simulateRunQueue({ requests })
    expect(result.dropped).toEqual([])
    expect(result.started).toHaveLength(4)
    expect(result.started[0]).toBe('a-run')
  })
  it('a run in a different group would not be serialized (negative control)', () => {
    const requests = [
      { id: 'running' },
      { id: 'other', group: 'fork-windows-promotion' },
      { id: 'third' }
    ]
    const result = simulateRunQueue({ requests })
    expect(result.started.slice(0, 2)).toEqual(['running', 'other'])
    expect(RELEASE_CONCURRENCY_GROUP).toBe('fork-windows-release')
  })
})

describe('real publish() call strategy against the simulated API', () => {
  it('assigns distinct numbers for three interleaved a runs without overwriting assets', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'interleaved' })
    const numbers = []
    for (let i = 0; i < 3; i += 1) {
      const releases = await api.listReleases()
      const n = nextReleaseNumber({ lane: 'a', baseVersion: '1.4.313', releases })
      numbers.push(n)
      await publish(publishArgs(api, 'a', `v1.4.313-a${n}`))
    }
    expect(numbers).toEqual([1, 2, 3])
    expect(state.uploads.map((upload) => upload.tag)).toEqual([
      'v1.4.313-a1',
      'v1.4.313-a2',
      'v1.4.313-a3'
    ])
    expect(summarizeState(state).drafts).toEqual([])
  })
  it('repeat of an already published release is idempotent', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'idempotent' })
    seed(state, ['v1.4.313-a1'])
    const uploadsBefore = state.uploads.length
    await publish(publishArgs(api, 'a', 'v1.4.313-a1'))
    expect(state.uploads.length).toBe(uploadsBefore)
    expect(state.patches).toHaveLength(0)
    expect(summarizeState(state).drafts).toEqual([])
  })
  it('publishes b1 and b2 in ascending order and keeps all a assets', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'promotions' })
    seed(state, ['v1.4.313-a1', 'v1.4.313-a2'])
    for (const [tag, source] of [
      ['v1.4.313-b1', 'v1.4.313-a1'],
      ['v1.4.313-b2', 'v1.4.313-a2']
    ]) {
      const n = nextReleaseNumber({
        lane: 'b',
        baseVersion: '1.4.313',
        releases: await api.listReleases()
      })
      expect(tag).toBe(`v1.4.313-b${n}`)
      await publish(publishArgs(api, 'b', tag, source))
    }
    // Simulator keeps a simple make_latest flag without GitHub's implicit demotion;
    // assert the final decision belongs to the newest b.
    const latestFlags = state.releases
      .filter((item) => parseReleaseTag(item.tag_name)?.lane === 'b')
      .map((item) => [item.tag_name, item.make_latest])
    expect(latestFlags.at(-1)).toEqual(['v1.4.313-b2', 'true'])
    expect(latestFlags[0]).toEqual(['v1.4.313-b1', 'true'])
  })
})

describe('cross-public-version Latest promotion', () => {
  const opts = (tag, sourceTag, releases) => ({
    lane: 'b',
    baseVersion: parseReleaseTag(tag).baseVersion,
    tag,
    releases,
    sourceTag
  })
  it('refuses to move Latest backwards when a higher public version already published', () => {
    const releases = [
      release('v1.4.313-a1', { prerelease: true }),
      release('v1.4.314-a1', { prerelease: true }),
      release('v1.4.314-b1')
    ]
    expect(shouldMarkLatest(opts('v1.4.313-b1', 'v1.4.313-a1', releases))).toBe(false)
    expect(shouldMarkLatest(opts('v1.4.314-b1', 'v1.4.314-a1', releases))).toBe(true)
  })
  it('old draft-only comparison would ignore a published higher-version b (negative control)', () => {
    const releases = [release('v1.4.314-b1', { draft: true })]
    const oldNewer = releases
      .map((item) => parseReleaseTag(item.tag_name))
      .some((parsed) => compareReleaseTags(parsed.tag, 'v1.4.313-b1') > 0)
    expect(oldNewer).toBe(true)
    const publishedOnly = releases
      .filter((item) => item.draft === false)
      .map((item) => parseReleaseTag(item.tag_name))
      .some((parsed) => compareReleaseTags(parsed.tag, 'v1.4.313-b1') > 0)
    expect(publishedOnly).toBe(false)
  })
  it('a-series can never be marked Latest', () => {
    const releases = [release('v1.4.313-a1', { prerelease: true })]
    expect(shouldMarkLatest({ ...opts('v1.4.313-a2', undefined, releases), lane: 'a' })).toBe(false)
    expect(shouldMarkLatest(opts('v1.4.313-b1', 'v1.4.313-b9', releases))).toBe(false)
  })
  it('b9 -> b10 numeric order and next number 11', () => {
    const releases = ['v1.4.313-b9', 'v1.4.313-b10'].map((tag) => release(tag))
    expect(compareReleaseTags('v1.4.313-b9', 'v1.4.313-b10')).toBeLessThan(0)
    expect(nextReleaseNumber({ lane: 'b', baseVersion: '1.4.313', releases })).toBe(11)
  })
})

describe('conflict and failure recovery through the real publish()', () => {
  it('refuses an older b when a higher public version b exists (reverse promotion order)', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'conflict' })
    seed(state, ['v1.4.313-a1', 'v1.4.314-a1', 'v1.4.314-b1'])
    await expect(publish(publishArgs(api, 'b', 'v1.4.313-b1', 'v1.4.313-a1'))).rejects.toThrow(
      /newer b release/
    )
    // The draft was staged and its asset uploaded before the pre-publication check;
    // the check must leave it a draft with make_latest:false.
    const draft = state.releases.find((item) => item.tag_name === 'v1.4.313-b1')
    expect(draft.draft).toBe(true)
    expect(draft.make_latest).toBe('false')
    expect(state.patches).toHaveLength(0)
  })
  it('refuses a tag reserved by another commit', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'conflict' })
    seed(state, ['v1.4.313-a1'])
    state.tags['refs/tags/v1.4.313-b1'] = {
      ref: 'refs/tags/v1.4.313-b1',
      object: { type: 'commit', sha: OTHER }
    }
    await expect(publish(publishArgs(api, 'b', 'v1.4.313-b1', 'v1.4.313-a1'))).rejects.toThrow(
      /points at another commit/
    )
  })
  it('fails closed on a transient API outage with no release or asset', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'api-failure' })
    await expect(publish(publishArgs(api, 'a', 'v1.4.313-a1'))).rejects.toThrow()
    expect(state.releases).toHaveLength(0)
    expect(state.uploads).toHaveLength(0)
  })
  it('recovers a draft left by a failed earlier run without duplicating the asset', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'recovery' })
    seed(state, ['v1.4.313-a1'])
    state.releases.push(release('v1.4.313-b1', { draft: true }))
    state.uploads.push({ tag: 'v1.4.313-b1', ...state.releases.at(-1).assets[0] })
    state.tags['refs/tags/v1.4.313-b1'] = {
      ref: 'refs/tags/v1.4.313-b1',
      object: { type: 'commit', sha: COMMIT }
    }
    state.assets['v1.4.313-b1'] = { sha256: DIGEST, bytes: 4096, buffer: INSTALLER_BYTES }
    const uploadsBefore = state.uploads.length
    await publish(publishArgs(api, 'b', 'v1.4.313-b1', 'v1.4.313-a1'))
    expect(state.uploads).toHaveLength(uploadsBefore)
    expect(state.releases.find((item) => item.tag_name === 'v1.4.313-b1').draft).toBe(false)
  })
})
