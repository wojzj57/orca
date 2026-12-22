import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  FORK_REPOSITORY,
  assertDraftAssetLocation,
  assertReleaseIdentity,
  buildReleaseNotes
} from './fork-release-policy.mjs'
import {
  createSimulatedApi,
  simulatePublication,
  summarizeState
} from './simulate-fork-release.mjs'
import { publish, verifyDraftAssetContents } from './publish-fork-release.mjs'

const COMMIT = '351fa105773b0c0473e065fc5194af32d6c4bdd7'
const OTHER = 'b'.repeat(40)
const TAG = 'v1.4.214-a1'
const VERSION = '1.4.214-a1'
const UNTAGGED = 'untagged-3037ff45b3310f9a73d9'
const INSTALLER = 'orca-windows-setup.exe'
const PAYLOAD = Buffer.from('orca-draft-asset-verification-fixture')
const SHA256 = createHash('sha256').update(PAYLOAD).digest('hex')
const BYTES = PAYLOAD.length
const notes = buildReleaseNotes({ version: VERSION, commit: COMMIT, sha256: SHA256, lane: 'a' })

function draft(overrides = {}) {
  const release = {
    id: 491028548,
    tag_name: TAG,
    target_commitish: COMMIT,
    draft: true,
    prerelease: true,
    body: notes,
    html_url: `https://github.com/${FORK_REPOSITORY}/releases/tag/${UNTAGGED}`,
    url: `https://api.github.com/repos/${FORK_REPOSITORY}/releases/491028548`,
    assets: [
      {
        id: 915246590,
        name: INSTALLER,
        state: 'uploaded',
        size: BYTES,
        digest: `sha256:${SHA256}`,
        url: `https://api.github.com/repos/${FORK_REPOSITORY}/releases/assets/915246590`,
        browser_download_url: `https://github.com/${FORK_REPOSITORY}/releases/download/${UNTAGGED}/${INSTALLER}`
      }
    ],
    ...overrides
  }
  return release
}

function opts(overrides = {}) {
  return {
    tag: TAG,
    commit: COMMIT,
    version: VERSION,
    lane: 'a',
    sha256: SHA256,
    bytes: BYTES,
    ...overrides
  }
}

function downloadApi(body = PAYLOAD) {
  return {
    downloadReleaseAsset: async ({ release, asset }) => {
      assertDraftAssetLocation(
        release,
        asset,
        new URL(asset.browser_download_url),
        release.tag_name
      )
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
    }
  }
}

describe('first-run untagged draft asset binding', () => {
  it('accepts the real GitHub untagged draft URL bound to its release and asset id', () => {
    const release = draft()
    expect(assertReleaseIdentity(release, opts()).id).toBe(915246590)
    const location = assertDraftAssetLocation(
      release,
      release.assets[0],
      new URL(release.assets[0].browser_download_url),
      TAG
    )
    expect(location.assetId).toBe(915246590)
    expect(location.assetUrl.href).toBe(
      `https://api.github.com/repos/${FORK_REPOSITORY}/releases/assets/915246590`
    )
    expect(location.untagged).toBe(UNTAGGED)
  })
  it('verifies draft asset bytes and digest through the trusted API before publication', async () => {
    expect(
      await verifyDraftAssetContents(downloadApi(), draft(), draft().assets[0], {
        digest: SHA256,
        bytes: BYTES
      })
    ).toEqual({
      bytes: BYTES,
      sha256: SHA256
    })
  })
  it('rejects wrong digest, size and a foreign download host', async () => {
    await expect(
      verifyDraftAssetContents(downloadApi(Buffer.from('tampered')), draft(), draft().assets[0], {
        digest: SHA256,
        bytes: BYTES
      })
    ).rejects.toThrow(/digest|bytes/)
    await expect(
      verifyDraftAssetContents(downloadApi(), draft(), draft().assets[0], {
        digest: 'd'.repeat(64),
        bytes: BYTES
      })
    ).rejects.toThrow(/digest/)
    const foreign = draft()
    foreign.assets[0].browser_download_url = `https://evil.example/${UNTAGGED}/${INSTALLER}`
    await expect(
      verifyDraftAssetContents(downloadApi(), foreign, foreign.assets[0], {
        digest: SHA256,
        bytes: BYTES
      })
    ).rejects.toThrow(/draft download URL/)
  })
  it('rejects an arbitrary untagged-looking URL, another release html_url and a foreign asset API url', () => {
    const arbitrary = draft()
    arbitrary.assets[0].browser_download_url = `https://github.com/${FORK_REPOSITORY}/releases/download/untagged-aaaaaaaaaaaaaaaaaaaa/${INSTALLER}`
    expect(() => assertReleaseIdentity(arbitrary, opts())).toThrow(/draft URL does not match/)
    const wrongHtml = draft({
      html_url: `https://github.com/${FORK_REPOSITORY}/releases/tag/${TAG}`
    })
    expect(() => assertReleaseIdentity(wrongHtml, opts())).toThrow(/draft URL does not match/)
    const wrongAssetUrl = draft()
    wrongAssetUrl.assets[0].url =
      'https://api.github.com/repos/other/orca/releases/assets/915246590'
    expect(() => assertReleaseIdentity(wrongAssetUrl, opts())).toThrow(/asset is not bound/)
    const wrongReleaseUrl = draft({ url: 'https://api.github.com/repos/wojzj57/orca/releases/999' })
    expect(() => assertReleaseIdentity(wrongReleaseUrl, opts())).toThrow(/asset is not bound/)
  })
  it('keeps the public URL strict for a published release and rejects untagged links after publication', () => {
    const published = draft({ draft: false })
    published.html_url = `https://github.com/${FORK_REPOSITORY}/releases/tag/${TAG}`
    published.assets[0].browser_download_url = `https://github.com/${FORK_REPOSITORY}/releases/download/${TAG}/${INSTALLER}`
    expect(assertReleaseIdentity(published, opts()).id).toBe(915246590)
    expect(() => assertReleaseIdentity(draft({ draft: false }), opts())).toThrow(
      /unexpected public download URL/
    )
  })
})

describe('publisher stage guards for an existing draft', () => {
  it('recovers an existing draft without re-uploading and publishes only after a full asset re-read', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'recovery' })
    const first = await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: '1.4.313',
      commit: COMMIT,
      artifactDir: '.notes/sim/draft-recovery/artifacts'
    })
    const release = state.releases.find((item) => item.tag_name === first.tag)
    release.draft = true
    release.html_url = `https://github.com/${FORK_REPOSITORY}/releases/tag/untagged-${'f'.repeat(20)}`
    release.assets[0].browser_download_url = `https://github.com/${FORK_REPOSITORY}/releases/download/untagged-${'f'.repeat(20)}/${INSTALLER}`
    const uploadsBefore = state.uploads.length
    const downloadsBefore = state.assetDownloads.length
    await publish({
      api,
      lane: 'a',
      tag: first.tag,
      version: first.version,
      baseVersion: '1.4.313',
      commit: COMMIT,
      bytes: first.bytes,
      digest: first.sha256,
      notes: buildReleaseNotes({
        version: first.version,
        commit: COMMIT,
        sha256: first.sha256,
        lane: 'a'
      }),
      installer: `.notes/sim/draft-recovery/artifacts/${first.tag}/orca-windows-setup.exe`
    })
    expect(state.uploads).toHaveLength(uploadsBefore)
    expect(state.assetDownloads.length).toBeGreaterThan(downloadsBefore)
    expect(state.releases.find((item) => item.tag_name === first.tag).draft).toBe(false)
    expect(summarizeState(state).drafts).toEqual([])
  })
  it('is idempotent on an already published release', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'idempotent' })
    const first = await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: '1.4.313',
      commit: COMMIT,
      artifactDir: '.notes/sim/draft-idempotent/artifacts'
    })
    const uploadsBefore = state.uploads.length
    await publish({
      api,
      lane: 'a',
      tag: first.tag,
      version: first.version,
      baseVersion: '1.4.313',
      commit: COMMIT,
      bytes: first.bytes,
      digest: first.sha256,
      notes: buildReleaseNotes({
        version: first.version,
        commit: COMMIT,
        sha256: first.sha256,
        lane: 'a'
      }),
      installer: `.notes/sim/draft-idempotent/artifacts/${first.tag}/orca-windows-setup.exe`
    })
    expect(state.uploads).toHaveLength(uploadsBefore)
  })
  it('rejects a draft asset whose downloaded digest or size differs from evidence', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'recovery' })
    await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: '1.4.313',
      commit: COMMIT,
      artifactDir: '.notes/sim/draft-tamper/artifacts'
    })
    const tag = state.releases[0].tag_name
    const verified = state.assets[tag]
    const release = state.releases[0]
    release.draft = true
    const untagged = `untagged-${'e'.repeat(20)}`
    release.html_url = `https://github.com/${FORK_REPOSITORY}/releases/tag/${untagged}`
    release.assets[0].browser_download_url = `https://github.com/${FORK_REPOSITORY}/releases/download/${untagged}/${INSTALLER}`
    state.assets[tag] = { ...verified, buffer: Buffer.from('tampered-draft-asset') }
    await expect(
      verifyDraftAssetContents(api, release, release.assets[0], {
        digest: verified.sha256,
        bytes: verified.bytes
      })
    ).rejects.toThrow(/digest|bytes/)
  })
  it('rejects a draft whose source commit or asset digest does not match the package', () => {
    expect(() => assertReleaseIdentity(draft(), opts({ commit: OTHER }))).toThrow(/points at/)
    const badDigest = draft()
    badDigest.assets[0].digest = `sha256:${'d'.repeat(64)}`
    expect(() => assertReleaseIdentity(badDigest, opts())).toThrow(/digest/)
  })
})

describe('published rerun is a no-op re-read of the canonical URL', () => {
  it('returns already-published with no asset upload, download or release patch', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'idempotent' })
    const first = await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: '1.4.313',
      commit: COMMIT,
      artifactDir: '.notes/sim/published-rerun/artifacts'
    })
    const release = state.releases.find((item) => item.tag_name === first.tag)
    expect(release.draft).toBe(false)
    expect(release.html_url).toBe(`https://github.com/${FORK_REPOSITORY}/releases/tag/${first.tag}`)
    expect(release.assets[0].browser_download_url).toBe(
      `https://github.com/${FORK_REPOSITORY}/releases/download/${first.tag}/${INSTALLER}`
    )
    const before = {
      uploads: state.uploads.length,
      downloads: state.assetDownloads.length,
      patches: state.patches.length,
      tagCreates: state.tagCreates.length,
      releases: state.releases.length
    }
    await publish({
      api,
      lane: 'a',
      tag: first.tag,
      version: first.version,
      baseVersion: '1.4.313',
      commit: COMMIT,
      bytes: first.bytes,
      digest: first.sha256,
      notes: buildReleaseNotes({
        version: first.version,
        commit: COMMIT,
        sha256: first.sha256,
        lane: 'a'
      }),
      installer: `.notes/sim/published-rerun/artifacts/${first.tag}/orca-windows-setup.exe`
    })
    expect({
      uploads: state.uploads.length,
      downloads: state.assetDownloads.length,
      patches: state.patches.length,
      tagCreates: state.tagCreates.length,
      releases: state.releases.length
    }).toEqual(before)
  })
  it('rejects a published release whose canonical download URL was replaced by an untagged link', () => {
    const published = draft({ draft: false })
    published.html_url = `https://github.com/${FORK_REPOSITORY}/releases/tag/${TAG}`
    expect(() => assertReleaseIdentity(published, opts())).toThrow(/unexpected public download URL/)
  })
})
