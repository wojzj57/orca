import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RELEASE_CONCURRENCY_GROUP, simulateRunQueue } from './fork-release-workflows.mjs'
import { createSimulatedApi, fakeArtifacts, summarizeState } from './simulate-fork-release.mjs'
import { publish, readPublicationAssets } from './publish-fork-release.mjs'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_INSTALLER_NAME,
  buildReleaseNotes,
  compareReleaseTags,
  nextReleaseNumber,
  parseReleaseTag,
  shouldMarkLatest
} from './fork-release-policy.mjs'
import { buildStableManifestAssets } from './fork-stable-manifest.mjs'
import { buildPromotionIdentity, serializePromotionIdentity } from './fork-promotion-identity.mjs'

const COMMIT = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const DIR = mkdtempSync(join(tmpdir(), 'orca-fork-concurrency-test-'))
const INSTALLER = join(DIR, 'orca-windows-setup.exe')
const INSTALLER_BYTES = Buffer.alloc(4096, 0xa5)
const DIGEST = createHash('sha256').update(INSTALLER_BYTES).digest('hex')
const SOURCE_BYTES = Buffer.from('legacy-a-installer-bytes')
const SOURCE_DIGEST = createHash('sha256').update(SOURCE_BYTES).digest('hex')
writeFileSync(INSTALLER, INSTALLER_BYTES)

const SOURCE_INSTALLER = join(DIR, 'legacy-a-setup.exe')
writeFileSync(SOURCE_INSTALLER, SOURCE_BYTES)

/** b publishes the full generated asset set, always through readPublicationAssets. */
function bAssetPaths(tag, sourceTag) {
  const directory = join(DIR, 'b-assets', tag)
  const { assets, evidence } = fakeArtifacts({
    tag,
    commit: COMMIT,
    sourceTag,
    bytes: 4096
  })
  mkdirSync(directory, { recursive: true })
  Object.entries(assets).forEach(([name, content]) => {
    writeFileSync(join(directory, name), content)
  })
  writeFileSync(join(directory, 'windows-x64-build.json'), JSON.stringify(evidence))
  return readPublicationAssets({
    lane: 'b',
    directory,
    tag,
    version: parseReleaseTag(tag).version,
    commit: COMMIT,
    sourceTag,
    evidence
  })
}

function bAssetDigest(tag, sourceTag) {
  return fakeArtifacts({ tag, commit: COMMIT, sourceTag, bytes: 4096 }).sha256
}

function installerFor() {
  return INSTALLER
}

/** Legacy single-exe asset shape: old a releases and old single-package drafts. */
function legacyAsset(tag, sha256 = DIGEST, bytes = 4096) {
  return {
    id: randomUUID(),
    name: FORK_INSTALLER_NAME,
    state: 'uploaded',
    size: bytes,
    digest: `sha256:${sha256}`,
    browser_download_url: `https://github.com/wojzj57/orca/releases/download/${tag}/${FORK_INSTALLER_NAME}`
  }
}

function manifestAssets(tag, sha256 = DIGEST, bytes = 4096) {
  const parsed = parseReleaseTag(tag)
  const sourceTag = `v${parsed.baseVersion}-a1`
  const { assets } = buildStableManifestAssets({
    tag,
    version: parsed.version,
    commit: COMMIT,
    sourceTag,
    installer: INSTALLER_BYTES
  })
  return FORK_B_PUBLIC_ASSETS.map((name) => {
    const content = assets[name]
    const asset = legacyAsset(
      tag,
      name === FORK_INSTALLER_NAME ? sha256 : createHash('sha256').update(content).digest('hex'),
      name === FORK_INSTALLER_NAME ? bytes : content.length
    )
    return {
      ...asset,
      name,
      browser_download_url: `https://github.com/wojzj57/orca/releases/download/${tag}/${name}`
    }
  })
}

function release(tag, { draft = false, prerelease = false, commit = COMMIT, assets } = {}) {
  const parsed = parseReleaseTag(tag)
  const sourceTag = parsed?.lane === 'b' ? `v${parsed.baseVersion}-a1` : undefined
  return {
    id: (parsed?.number ?? 1) + (parsed?.lane === 'b' ? 100 : 0),
    tag_name: tag,
    target_commitish: commit,
    draft,
    prerelease,
    make_latest: 'false',
    body: buildReleaseNotes({
      version: parsed?.version ?? tag,
      commit,
      sha256: parsed?.lane === 'a' ? SOURCE_DIGEST : DIGEST,
      lane: parsed?.lane ?? 'a',
      sourceTag
    }),
    assets:
      assets ??
      (parsed?.lane === 'b'
        ? manifestAssets(tag)
        : [legacyAsset(tag, SOURCE_DIGEST, SOURCE_BYTES.length)]),
    html_url: `https://github.com/wojzj57/orca/releases/tag/${tag}`
  }
}

function seed(state, tags) {
  state.releases = tags.map((tag) =>
    release(tag, { prerelease: parseReleaseTag(tag)?.lane === 'a' })
  )
  state.assets = Object.fromEntries(
    state.releases.map((item) => [
      item.tag_name,
      parseReleaseTag(item.tag_name)?.lane === 'a'
        ? { sha256: SOURCE_DIGEST, bytes: SOURCE_BYTES.length }
        : { sha256: DIGEST, bytes: 4096 }
    ])
  )
  for (const item of state.releases) {
    state.tags[`refs/tags/${item.tag_name}`] = {
      ref: `refs/tags/${item.tag_name}`,
      object: { type: 'commit', sha: item.target_commitish }
    }
    for (const asset of item.assets ?? []) {
      state.assetBytes[`${item.tag_name}/${asset.name}`] =
        asset.name === FORK_INSTALLER_NAME && parseReleaseTag(item.tag_name)?.lane === 'a'
          ? SOURCE_BYTES
          : Buffer.alloc(asset.size, 0xa5)
    }
  }
}

async function publishArgs(api, lane, tag, sourceTag) {
  const parsed = parseReleaseTag(tag)
  const publishArgsDigest = lane === 'b' ? { digest: bAssetDigest(tag, sourceTag) } : {}
  let selectedIdentity
  if (lane === 'b') {
    const releases = await api.listReleases()
    const selected = releases.find((release) => release.tag_name === sourceTag)
    if (selected) {
      selectedIdentity = serializePromotionIdentity(
        buildPromotionIdentity({
          selected,
          asset: selected.assets.find((item) => item.name === FORK_INSTALLER_NAME),
          sourceTag,
          commit: COMMIT
        })
      )
    }
  }
  return {
    ...(selectedIdentity ? { selectedIdentity } : {}),
    api,
    lane,
    tag,
    version: parsed.version,
    baseVersion: parsed.baseVersion,
    commit: COMMIT,
    bytes: lane === 'a' ? SOURCE_BYTES.length : 4096,
    digest: lane === 'a' ? SOURCE_DIGEST : DIGEST,
    ...publishArgsDigest,
    notes: buildReleaseNotes({
      version: parsed.version,
      commit: COMMIT,
      sha256: lane === 'a' ? SOURCE_DIGEST : (publishArgsDigest.digest ?? DIGEST),
      lane,
      sourceTag
    }),
    sourceTag,
    installer: lane === 'a' ? SOURCE_INSTALLER : installerFor(tag),
    ...(lane === 'b'
      ? { assets: bAssetPaths(tag, sourceTag), digest: bAssetDigest(tag, sourceTag) }
      : {})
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
      await publish(await publishArgs(api, 'a', `v1.4.313-a${n}`))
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
    await publish(await publishArgs(api, 'a', 'v1.4.313-a1'))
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
      await publish(await publishArgs(api, 'b', tag, source))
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
    await expect(
      publish(await publishArgs(api, 'b', 'v1.4.313-b1', 'v1.4.313-a1'))
    ).rejects.toThrow(/newer b release/)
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
    await expect(
      publish(await publishArgs(api, 'b', 'v1.4.313-b1', 'v1.4.313-a1'))
    ).rejects.toThrow(/points at another commit/)
  })
  it('fails closed on a transient API outage with no release or asset', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'api-failure' })
    await expect(publish(await publishArgs(api, 'a', 'v1.4.313-a1'))).rejects.toThrow()
    expect(state.releases).toHaveLength(0)
    expect(state.uploads).toHaveLength(0)
  })
  it('recovers a draft left by a failed earlier run without duplicating the asset', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'recovery' })
    seed(state, ['v1.4.313-a1'])
    const recoveredArgs = await publishArgs(api, 'b', 'v1.4.313-b1', 'v1.4.313-a1')
    const untagged = `untagged-${'e'.repeat(20)}`
    state.releases.push({
      ...release('v1.4.313-b1', {
        draft: true,
        assets: Object.keys(recoveredArgs.assets).map((name) => {
          const content = readFileSync(recoveredArgs.assets[name])
          return {
            ...legacyAsset(
              'v1.4.313-b1',
              createHash('sha256').update(content).digest('hex'),
              content.length
            ),
            name,
            browser_download_url: `https://github.com/wojzj57/orca/releases/download/${untagged}/${name}`
          }
        })
      }),
      body: recoveredArgs.notes
    })
    const draftRelease = state.releases.at(-1)
    draftRelease.html_url = `https://github.com/wojzj57/orca/releases/tag/${untagged}`
    draftRelease.url = `https://api.github.com/repos/wojzj57/orca/releases/${draftRelease.id}`
    for (const asset of draftRelease.assets) {
      asset.url = `https://api.github.com/repos/wojzj57/orca/releases/assets/${asset.id}`
    }
    state.uploads.push(
      ...draftRelease.assets.map((asset) => ({ tag: draftRelease.tag_name, ...asset }))
    )
    state.assets[draftRelease.tag_name] = {}
    for (const [name, path] of Object.entries(recoveredArgs.assets)) {
      const body = readFileSync(path)
      state.assetBytes[`v1.4.313-b1/${name}`] = body
      state.assets[draftRelease.tag_name][name] = body
    }
    state.tags['refs/tags/v1.4.313-b1'] = {
      ref: 'refs/tags/v1.4.313-b1',
      object: { type: 'commit', sha: COMMIT }
    }
    const uploadsBefore = state.uploads.length
    await publish(recoveredArgs)
    expect(state.uploads).toHaveLength(uploadsBefore)
    expect(state.releases.find((item) => item.tag_name === 'v1.4.313-b1').draft).toBe(false)
  })
})
