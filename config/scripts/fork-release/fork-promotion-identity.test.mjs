import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { planPromotion } from './plan-fork-promotion.mjs'
import { publish, readPublicationAssets, runReleaseCommand } from './publish-fork-release.mjs'
import { createSimulatedApi, simulatePublication } from './simulate-fork-release.mjs'
import {
  FORK_BUILD_TARGET,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  buildReleaseNotes,
  parseReleaseTag
} from './fork-release-policy.mjs'
import { buildStableManifestAssets } from './fork-stable-manifest.mjs'
import {
  PROMOTION_IDENTITY_ENV,
  buildPromotionIdentity,
  assertSourceMatchesPlan,
  assertSourceNotesVersion,
  parsePromotionIdentity,
  serializePromotionIdentity
} from './fork-promotion-identity.mjs'

const COMMIT = 'a'.repeat(40)
const BASE = '1.4.313'
const SOURCE = 'v1.4.313-a2'
const TAG = 'v1.4.313-b1'
const VERSION = '1.4.313-b1'
const DIR = mkdtempSync(join(tmpdir(), 'orca-promotion-identity-test-'))
mkdirSync(join(DIR, TAG), { recursive: true })

async function seed(api, state, dir = DIR) {
  for (let i = 0; i < 3; i += 1) {
    await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: BASE,
      commit: COMMIT,
      artifactDir: dir
    })
  }
}

async function plannedIdentity(api, env = { SOURCE_TAG: SOURCE }) {
  const plan = await planPromotion({ env, api })
  return plan.selectedIdentity
}

function identityFor(selected) {
  return serializePromotionIdentity(
    buildPromotionIdentity({
      selected,
      asset: selected.assets.find((item) => item.name === 'orca-windows-setup.exe'),
      sourceTag: SOURCE,
      commit: COMMIT
    })
  )
}

function writePromotionArtifacts(commit, sourceTag) {
  const { assets } = buildStableManifestAssets({
    tag: TAG,
    version: VERSION,
    commit,
    sourceTag,
    installer: Buffer.from('self-contained-b1-installer'),
    releaseDate: '2026-12-21T00:00:00.000Z'
  })
  const dir = join(DIR, TAG)
  for (const [name, content] of Object.entries(assets)) {
    writeFileSync(join(dir, name), content)
  }
  const installer = readFileSync(join(dir, 'orca-windows-setup.exe'))
  const digest = createHash('sha256').update(installer).digest('hex')
  const localEvidence = {
    target: FORK_BUILD_TARGET,
    file: FORK_INSTALLER_NAME,
    tag: TAG,
    version: VERSION,
    commit,
    bytes: installer.length,
    sha256: digest,
    installerSignature: 'NotSigned',
    installerSigner: '',
    appSignature: 'NotSigned',
    architecture: 'x64',
    publicUpdates: 'disabled',
    updateFeed: 'https://127.0.0.1/fork-updates-disabled/',
    releaseDate: '2026-12-21T00:00:00.000Z'
  }
  writeFileSync(join(dir, 'windows-x64-build.json'), JSON.stringify(localEvidence, null, 2))
  return { dir, localEvidence, digest }
}

function runPromotion(api, identity, sourceTag = SOURCE) {
  const { dir } = writePromotionArtifacts(COMMIT, sourceTag)
  return runReleaseCommand(
    ['publish', 'b', BASE, COMMIT, dir, sourceTag],
    { [PROMOTION_IDENTITY_ENV]: identity },
    () => api
  )
}

async function publishArgs({ api, identity, commit = COMMIT, sourceTag = SOURCE }) {
  const { dir, localEvidence, digest } = writePromotionArtifacts(commit, sourceTag)
  return {
    api,
    lane: 'b',
    tag: TAG,
    version: VERSION,
    baseVersion: BASE,
    commit,
    bytes: localEvidence.bytes,
    digest,
    notes: buildReleaseNotes({
      version: VERSION,
      commit,
      sha256: digest,
      lane: 'b',
      sourceTag
    }),
    sourceTag,
    selectedIdentity: identity,
    assets: readPublicationAssets({
      lane: 'b',
      directory: dir,
      tag: TAG,
      version: VERSION,
      commit,
      sourceTag,
      evidence: localEvidence
    })
  }
}

function replaceSourceAsset(state, { body, digest, size, notesVersion, assetId, releaseId } = {}) {
  const release = state.releases.find((item) => item.tag_name === SOURCE)
  const asset = release.assets[0]
  const bytes = body ?? Buffer.from('replaced-foreign-a-body')
  const newDigest = digest ?? createHash('sha256').update(bytes).digest('hex')
  asset.digest = `sha256:${newDigest}`
  asset.size = size ?? bytes.length
  if (assetId !== undefined) {
    asset.id = assetId
  }
  if (releaseId !== undefined) {
    release.id = releaseId
  }
  release.body = buildReleaseNotes({
    version: notesVersion ?? '1.4.313-a2',
    commit: COMMIT,
    sha256: newDigest,
    lane: 'a'
  })
  state.assets[SOURCE]['orca-windows-setup.exe'] = bytes
  state.assetBytes[`${SOURCE}/orca-windows-setup.exe`] = bytes
  const upload = state.uploads.find((item) => item.tag === SOURCE)
  upload.digest = `sha256:${newDigest}`
  upload.size = asset.size
  if (assetId !== undefined) {
    upload.id = assetId
  }
  return release
}

describe('trusted promotion identity contract', () => {
  it('keeps the plan output private to the workflow and out of the v1 public manifest', () => {
    const workflow = parse(
      readFileSync(
        join(import.meta.dirname, '../../../.github/workflows/fork-windows-promotion.yml'),
        'utf8'
      )
    )
    expect(workflow.jobs.plan.outputs.selected_identity).toBe(
      '${{ steps.plan.outputs.selected_identity }}'
    )
    const publishStep = workflow.jobs.publish.steps.find((step) => step.env?.SOURCE_TAG)
    expect(publishStep.env[PROMOTION_IDENTITY_ENV]).toBe(
      '${{ needs.plan.outputs.selected_identity }}'
    )
    const { assets } = buildStableManifestAssets({
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE,
      installer: Buffer.from('test-generated-b1-installer'),
      releaseDate: '2026-12-21T00:00:00.000Z'
    })
    const manifestPath = join(DIR, FORK_MANIFEST_NAME)
    writeFileSync(manifestPath, assets[FORK_MANIFEST_NAME])
    const manifest = readFileSync(manifestPath, 'utf8')
    expect(manifest).not.toContain('selected_identity')
    expect(manifest).not.toContain('assetId')
    expect(manifest).not.toContain('releaseId')
    expect(manifest).toContain('sourceTag: v1.4.313-a2')
  })
  it('rejects an unchecked or malformed trusted identity', () => {
    expect(() => parsePromotionIdentity(undefined)).toThrow(/Missing trusted promotion identity/)
    expect(() => parsePromotionIdentity('{}')).toThrow(/exactly the plan-observed fields/)
    expect(() => parsePromotionIdentity('{')).toThrow(/not valid JSON/)
    expect(() => parsePromotionIdentity('[]')).toThrow(/JSON object/)
    expect(() =>
      assertSourceNotesVersion(
        'Windows x64 NSIS prerelease 1.4.313-a1 (a-series, public prerelease).',
        SOURCE
      )
    ).toThrow(/declare a different version/)
    expect(() =>
      assertSourceNotesVersion('legacy notes without a version line', SOURCE)
    ).not.toThrow()
  })
})

describe('promotion identity behavior through real production functions', () => {
  it('promotes the planned a3 through the command environment even with a newer a4', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'command' })
    await seed(api, state)
    await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: BASE,
      commit: 'b'.repeat(40),
      artifactDir: DIR
    })
    const sourceTag = 'v1.4.313-a3'
    const plan = await planPromotion({ api, env: { SOURCE_TAG: sourceTag } })
    expect(plan.commit).toBe(COMMIT)
    await runPromotion(api, plan.selectedIdentity, sourceTag)
    expect(state.releases.find((item) => item.tag_name === TAG)).toMatchObject({
      target_commitish: COMMIT,
      draft: false,
      prerelease: false,
      body: expect.stringContaining('Promoted from: v1.4.313-a3')
    })
  })
  it('refuses missing, malformed or already parsed plan inputs before reserving a tag', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'invalid-plan' })
    await seed(api, state)
    const parsed = parsePromotionIdentity(await plannedIdentity(api))
    for (const input of [undefined, '{', '{}', parsed]) {
      await expect(runPromotion(api, input)).rejects.toThrow(/promotion identity/i)
    }
    expect(state.tags[`refs/tags/${TAG}`]).toBeUndefined()
  })
  it('passes normally with an unchanged selected a release', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'normal' })
    await seed(api, state)
    const identity = await plannedIdentity(api)
    await publish(await publishArgs({ api, identity }))
    const published = state.releases.find((item) => item.tag_name === TAG)
    expect(published.draft).toBe(false)
    expect(published.body).toContain(`Promoted from: ${SOURCE}`)
    const parsed = parsePromotionIdentity(identity)
    expect(parsed.sourceTag).toBe(SOURCE)
    expect(parsed.commit).toBe(COMMIT)
    expect(state.uploads.filter((item) => item.tag === TAG)).toHaveLength(3)
  })
  it('rejects a self-consistent replacement of the source asset and its records after selection', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'self-consistent-replace' })
    await seed(api, state)
    const identity = await plannedIdentity(api)
    replaceSourceAsset(state)
    const selected = (await api.listReleases()).find((item) => item.tag_name === SOURCE)
    expect(() =>
      assertSourceMatchesPlan({ selected, sourceTag: SOURCE, selectedCommit: COMMIT, identity })
    ).toThrow(/installer identity changed after the plan/)
    await expect(runPromotion(api, identity)).rejects.toThrow(
      /installer identity changed after the plan/
    )
    expect(state.tags[`refs/tags/${TAG}`]).toBeUndefined()
    expect(state.releases.some((item) => item.tag_name === TAG)).toBe(false)
    expect(state.patches.every((patch) => parseReleaseTag(patch.tag)?.lane === 'a')).toBe(true)
  })
  it('rejects a same-name replacement with a different asset id or release id', async () => {
    for (const key of ['assetId', 'releaseId']) {
      const { api, state } = createSimulatedApi({ scenario: `same-name-${key}` })
      await seed(api, state)
      const identity = await plannedIdentity(api)
      replaceSourceAsset(state, { [key]: `foreign-${key}` })
      const selected = (await api.listReleases()).find((item) => item.tag_name === SOURCE)
      expect(() =>
        assertSourceMatchesPlan({ selected, sourceTag: SOURCE, selectedCommit: COMMIT, identity })
      ).toThrow()
      await expect(publish(await publishArgs({ api, identity }))).rejects.toThrow(
        /changed after the plan/
      )
    }
  })
  it('rejects a source whose notes declare a different version', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'misdeclared-version' })
    await seed(api, state)
    const identity = await plannedIdentity(api)
    const release = state.releases.find((item) => item.tag_name === SOURCE)
    const digest = release.assets[0].digest.slice(7)
    replaceSourceAsset(state, {
      notesVersion: '1.4.313-a1',
      digest,
      body: state.assetBytes[`${SOURCE}/orca-windows-setup.exe`]
    })
    expect(release.tag_name).toBe(SOURCE)
    const selected = (await api.listReleases()).find((item) => item.tag_name === SOURCE)
    expect(() =>
      assertSourceMatchesPlan({ selected, sourceTag: SOURCE, selectedCommit: COMMIT, identity })
    ).toThrow(/notes declare a different version/)
    await expect(publish(await publishArgs({ api, identity }))).rejects.toThrow(
      /notes declare a different version/
    )
  })
  it('keeps an already published release read-only on retry', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'late-change' })
    await seed(api, state)
    const identity = await plannedIdentity(api)
    const args = await publishArgs({ api, identity })
    await publish(args)
    const published = state.releases.find((item) => item.tag_name === TAG)
    expect(published.draft).toBe(false)
    // Retry of an already published release remains a read-only no-op.
    const before = {
      uploads: state.uploads.length,
      patches: state.patches.length,
      releases: state.releases.length
    }
    await publish(args)
    expect({
      uploads: state.uploads.length,
      patches: state.patches.length,
      releases: state.releases.length
    }).toEqual(before)
  })
  it('recovers a draft left by an earlier failed run with the same trusted identity', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'retry-recovery' })
    await seed(api, state)
    const identity = identityFor(
      (await api.listReleases()).find((item) => item.tag_name === SOURCE)
    )
    await publish(await publishArgs({ api, identity }))
    const release = state.releases.find((item) => item.tag_name === TAG)
    release.draft = true
    const untagged = `untagged-${'f'.repeat(20)}`
    release.html_url = `https://github.com/wojzj57/orca/releases/tag/${untagged}`
    for (const asset of release.assets) {
      asset.browser_download_url = `https://github.com/wojzj57/orca/releases/download/${untagged}/${asset.name}`
    }
    const uploadsBefore = state.uploads.length
    await publish(await publishArgs({ api, identity }))
    expect(state.uploads).toHaveLength(uploadsBefore)
    expect(state.releases.find((item) => item.tag_name === TAG).draft).toBe(false)
  })
  it('stops before the final turn when the source changes after a draft was staged', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'final-turn-change' })
    await seed(api, state)
    const identity = await plannedIdentity(api)
    const listReleases = api.listReleases
    api.listReleases = async () => {
      if (state.releases.some((item) => item.tag_name === TAG && item.draft)) {
        replaceSourceAsset(state)
      }
      return listReleases()
    }
    await expect(runPromotion(api, identity)).rejects.toThrow(
      /installer identity changed after the plan/
    )
    expect(state.releases.find((item) => item.tag_name === TAG).draft).toBe(true)
  })
  it('keeps older b release notes and the a/b distinct-byte checks intact', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'legacy-notes' })
    await seed(api, state)
    const identity = await plannedIdentity(api)
    await publish(await publishArgs({ api, identity }))
    const a = state.releases.find((item) => item.tag_name === SOURCE)
    const b = state.releases.find((item) => item.tag_name === TAG)
    expect(a.assets[0].digest).not.toBe(
      b.assets.find((item) => item.name === 'orca-windows-setup.exe').digest
    )
    expect(b.body).toContain(`Windows x64 NSIS release ${VERSION} repackaged from ${SOURCE}.`)
    expect(b.body).toContain(`Promoted from: ${SOURCE}`)
    expect(parsePromotionIdentity(identity).assetSha256).toBe(a.assets[0].digest.slice(7))
  })
})
