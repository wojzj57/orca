import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FORK_B_PUBLIC_ASSETS,
  parseReleaseTag,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_EVIDENCE_NAME,
  FORK_SIGNATURE_NAME,
  buildReleaseNotes
} from './fork-release-policy.mjs'
import {
  buildStableManifestAssets,
  createFixtureSignature,
  verifyStableManifestAssets
} from './fork-stable-manifest.mjs'
import { publish } from './publish-fork-release.mjs'
import { verifyForkArtifact } from './verify-fork-artifact.mjs'
import {
  createSimulatedApi,
  simulatePublication,
  summarizeState
} from './simulate-fork-release.mjs'

const COMMIT = 'a'.repeat(40)
const OTHER_COMMIT = 'b'.repeat(40)
const BASE = '1.4.313'
const SOURCE_TAG = 'v1.4.313-a3'
const TAG = 'v1.4.313-b10'
const VERSION = '1.4.313-b10'
const RELEASE_DATE = '2026-12-21T00:00:00.000Z'
const INSTALLER = Buffer.from('b10-installer-fixture-bytes')
const A_INSTALLER = Buffer.from('a3-installer-fixture-bytes')

function evidenceFor({ tag, version, commit, installer, releaseDate = RELEASE_DATE }) {
  return {
    tag,
    commit,
    version,
    target: 'win32-x64-nsis',
    file: FORK_INSTALLER_NAME,
    bytes: installer.length,
    sha256: createHash('sha256').update(installer).digest('hex'),
    installerSignature: 'NotSigned',
    installerSigner: '',
    appSignature: 'NotSigned',
    architecture: 'x64',
    publicUpdates: 'disabled',
    updateFeed: 'https://127.0.0.1/fork-updates-disabled/',
    releaseDate
  }
}

function writeArtifacts({ tag, version, commit, installer, sourceTag, assets }) {
  const directory = mkdtempSync(join(tmpdir(), 'orca-fork-stable-promotion-'))
  for (const [name, content] of Object.entries(assets)) {
    writeFileSync(join(directory, name), content)
  }
  writeFileSync(
    join(directory, FORK_EVIDENCE_NAME),
    JSON.stringify(evidenceFor({ tag, version, commit, installer }), null, 2)
  )
  return { directory, sourceTag, evidence: evidenceFor({ tag, version, commit, installer }) }
}

function bAssets({ assets, evidence, tag = TAG, version = VERSION, commit = COMMIT } = {}) {
  return {
    assets:
      assets ??
      buildStableManifestAssets({
        tag,
        version,
        commit,
        sourceTag: SOURCE_TAG,
        installer: INSTALLER,
        releaseDate: RELEASE_DATE
      }).assets,
    evidence: evidence ?? evidenceFor({ tag, version, commit, installer: INSTALLER })
  }
}

async function seedSource({ api, state, artifactDir }) {
  for (let i = 0; i < 3; i += 1) {
    await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: BASE,
      commit: COMMIT,
      artifactDir
    })
  }
}

describe('b10 promotion through the real production functions', () => {
  it('generates a portable b10 asset set and verifies it via the production artifact gate', async () => {
    const { assets, evidence } = bAssets()
    const written = writeArtifacts({
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      installer: INSTALLER,
      sourceTag: SOURCE_TAG,
      assets
    })
    expect(Object.keys(assets).sort()).toEqual(FORK_B_PUBLIC_ASSETS.slice().sort())
    expect(
      await verifyForkArtifact(written.directory, TAG, VERSION, COMMIT, SOURCE_TAG)
    ).toMatchObject({
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      bytes: INSTALLER.length
    })
    expect(
      verifyStableManifestAssets({
        assets,
        tag: TAG,
        version: VERSION,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        evidence
      }).signaturesVerified
    ).toBe(false)
    expect(assets[FORK_SIGNATURE_NAME]).toBeUndefined()
  })
  it('rejects a missing b attachment instead of falling back to the legacy single-exe shape', async () => {
    const { assets } = bAssets()
    for (const name of FORK_B_PUBLIC_ASSETS) {
      const incomplete = { ...assets }
      delete incomplete[name]
      await expect(
        verifyForkArtifact(
          writeArtifacts({
            tag: TAG,
            version: VERSION,
            commit: COMMIT,
            installer: INSTALLER,
            sourceTag: SOURCE_TAG,
            assets: incomplete
          }).directory,
          TAG,
          VERSION,
          COMMIT,
          SOURCE_TAG
        )
      ).rejects.toThrow()
    }
  })
  it('keeps the legacy a single-exe path and rejects a manifest there', async () => {
    const aAssets = { [FORK_INSTALLER_NAME]: A_INSTALLER }
    const aDir = writeArtifacts({
      tag: SOURCE_TAG,
      version: '1.4.313-a3',
      commit: COMMIT,
      installer: A_INSTALLER,
      sourceTag: SOURCE_TAG,
      assets: aAssets
    })
    expect(
      await verifyForkArtifact(aDir.directory, SOURCE_TAG, '1.4.313-a3', COMMIT)
    ).toMatchObject({
      tag: SOURCE_TAG,
      bytes: A_INSTALLER.length
    })
    const withManifest = {
      ...aAssets,
      [FORK_MANIFEST_NAME]: bAssets().assets[FORK_MANIFEST_NAME]
    }
    await expect(
      verifyForkArtifact(
        writeArtifacts({
          tag: SOURCE_TAG,
          version: '1.4.313-a3',
          commit: COMMIT,
          installer: A_INSTALLER,
          sourceTag: SOURCE_TAG,
          assets: withManifest
        }).directory,
        SOURCE_TAG,
        '1.4.313-a3',
        COMMIT
      )
    ).rejects.toThrow(/legacy single-exe lane/)
  })
  it('lets different versions carry different bytes while both a and b evidence are checked', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'b10-promotion' })
    await seedSource({ api, state, artifactDir: '.notes/sim/b10-promotion/artifacts' })
    const a = (await api.listReleases()).find((release) => release.tag_name === SOURCE_TAG)
    const b = await simulatePublication({
      api,
      state,
      lane: 'b',
      baseVersion: BASE,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      artifactDir: '.notes/sim/b10-promotion/artifacts'
    })
    expect(b.sha256).not.toBe(a.assets[0].digest.slice(7))
    expect(state.uploads.filter((upload) => upload.tag === b.tag)).toHaveLength(3)
    expect(
      state.downloadChecks.filter((check) => check.readBack && check.tag === b.tag)
    ).toHaveLength(3)
    expect(state.assetDownloads.some((download) => download.tag === b.tag)).toBe(true)
    expect(summarizeState(state).drafts).toEqual([])
    expect(summarizeState(state).errors).toEqual([])
    expect(summarizeState(state).latest).toContain(b.tag)
  })
  it('stops publication when a same-named b asset is replaced by different bytes', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'happy' })
    await seedSource({ api, state, artifactDir: '.notes/sim/b10-tamper/artifacts' })
    state.scenario = 'asset-tamper'
    const before = state.releases.length
    const uploadsBefore = state.uploads.length
    await expect(
      simulatePublication({
        api,
        state,
        lane: 'b',
        baseVersion: BASE,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        artifactDir: '.notes/sim/b10-tamper/artifacts'
      })
    ).rejects.toThrow(/draft asset digest|read-back digest/)
    expect(state.releases.length).toBe(before + 1)
    expect(state.uploads.length).toBeGreaterThan(uploadsBefore)
    expect(state.releases.at(-1).draft).toBe(true)
    expect(state.patches.every((patch) => parseReleaseTag(patch.tag)?.lane === 'a')).toBe(true)
  })
  it('refuses to publish when the API rejects an attachment upload', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'happy' })
    await seedSource({ api, state, artifactDir: '.notes/sim/b10-upload-reject/artifacts' })
    state.scenario = 'upload-rejected'
    await expect(
      simulatePublication({
        api,
        state,
        lane: 'b',
        baseVersion: BASE,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        artifactDir: '.notes/sim/b10-upload-reject/artifacts'
      })
    ).rejects.toThrow(/upload failed|422/)
    expect(state.releases.at(-1).draft).toBe(true)
    expect(state.uploads.length).toBe(3)
    expect(state.patches.every((patch) => parseReleaseTag(patch.tag)?.lane === 'a')).toBe(true)
  })
  it('refuses a promotion from a draft or a replaced source tag', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'draft-source' })
    await seedSource({ api, state, artifactDir: '.notes/sim/b10-draft-source/artifacts' })
    const selected = state.releases.find((release) => release.tag_name === SOURCE_TAG)
    selected.draft = true
    await expect(
      simulatePublication({
        api,
        state,
        lane: 'b',
        baseVersion: BASE,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        artifactDir: '.notes/sim/b10-draft-source/artifacts'
      })
    ).rejects.toThrow(/not published|prerelease source/)
    const { api: api2 } = createSimulatedApi({ scenario: 'source-replace' })
    await expect(
      publish({
        api: api2,
        lane: 'b',
        tag: TAG,
        version: VERSION,
        baseVersion: BASE,
        commit: OTHER_COMMIT,
        bytes: INSTALLER.length,
        digest: createHash('sha256').update(INSTALLER).digest('hex'),
        notes: buildReleaseNotes({
          version: VERSION,
          commit: OTHER_COMMIT,
          sha256: createHash('sha256').update(INSTALLER).digest('hex'),
          lane: 'b',
          sourceTag: SOURCE_TAG
        }),
        sourceTag: SOURCE_TAG,
        assets: {}
      })
    ).rejects.toThrow(/trusted promotion identity|commit SHA|No published commit/)
  })
})

describe('trusted b10 fixture path', () => {
  it('verifies signature over the original manifest bytes and never produces one without an injected signer', () => {
    const keys = createFixtureSignature()
    const { assets, manifestBytes } = buildStableManifestAssets({
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      installer: INSTALLER,
      releaseDate: RELEASE_DATE,
      signer: keys.sign
    })
    expect(assets[FORK_SIGNATURE_NAME]).toBeDefined()
    const verifier = (bytes, signature) => {
      expect(bytes.equals(manifestBytes)).toBe(true)
      keys.verify(bytes, signature)
    }
    const verified = verifyStableManifestAssets({
      assets,
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      verifier
    })
    expect(verified.signaturesVerified).toBe(true)
    expect(() =>
      verifyStableManifestAssets({
        assets: {
          ...assets,
          [FORK_MANIFEST_NAME]: Buffer.from(
            manifestBytes.toString('utf8').replace('schemaVersion: 1', 'schemaVersion: 2')
          )
        },
        tag: TAG,
        version: VERSION,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        verifier
      })
    ).toThrow()
  })
})
