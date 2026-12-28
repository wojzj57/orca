#!/usr/bin/env node
// Real GitHub publication is gated behind an explicit, separate authorization flag. Every local run uses the simulator.

import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  FORK_BUILD_TARGET,
  FORK_EVIDENCE_NAME,
  FORK_INSTALLER_NAME,
  FORK_REPOSITORY,
  assertBuildEvidence,
  assertEventContext,
  assertPromotionSource,
  assertReleaseIdentity,
  buildReleaseNotes,
  createReleaseApi,
  compareReleaseTags,
  nextReleaseNumber,
  parseReleaseTag,
  resolveTagCommit,
  shouldMarkLatest
} from './fork-release-policy.mjs'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_MANIFEST_NAME,
  buildStableManifestAssets,
  verifyStableManifestAssets
} from './fork-stable-manifest.mjs'
import {
  assertSourceMatchesPlan,
  assertSourceNotesVersion,
  parsePromotionIdentity,
  PROMOTION_IDENTITY_ENV
} from './fork-promotion-identity.mjs'

const USAGE =
  'Usage: node publish-fork-release.mjs <verify|publish> <lane> <base-version> <commit> <artifact-dir> [source-tag]'
const SHA_PATTERN = /^[a-f0-9]{40}$/

async function sha256(stream) {
  const hash = createHash('sha256')
  for await (const chunk of stream) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

function createAuthorizedReleaseApi() {
  if (process.env.ORCA_FORK_RELEASE_AUTHORIZED !== '1') {
    throw new Error(
      'Real GitHub publication is not authorized locally (ORCA_FORK_RELEASE_AUTHORIZED=1 required in GitHub Actions).'
    )
  }
  assertEventContext({
    repository: process.env.GITHUB_REPOSITORY,
    eventName: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    serverUrl: process.env.GITHUB_SERVER_URL,
    apiUrl: process.env.GITHUB_API_URL
  })
  if (!process.env.GH_TOKEN) {
    throw new Error('GH_TOKEN is required for publication.')
  }
  return createReleaseApi({ token: process.env.GH_TOKEN })
}

export async function runReleaseCommand(args, env, getApi) {
  const [command, lane, baseVersion, commit, directory, sourceTag, ...extra] = args
  if (
    !['verify', 'publish'].includes(command) ||
    !['a', 'b'].includes(lane) ||
    !/^\d+\.\d+\.\d+$/.test(baseVersion ?? '') ||
    !SHA_PATTERN.test(commit ?? '') ||
    !directory ||
    (lane === 'b' && !sourceTag) ||
    (lane === 'a' && sourceTag) ||
    extra.length
  ) {
    throw new Error(USAGE)
  }
  const { evidence, installer, bytes, sha256: digest } = await readArtifactsExact(directory, commit)

  const parsed = parseReleaseTag(evidence.tag)
  if (!parsed || parsed.baseVersion !== baseVersion || parsed.lane !== lane) {
    throw new Error(`Evidence tag ${evidence.tag} does not match ${baseVersion} ${lane}-lane.`)
  }
  const tag = parsed.tag
  const version = parsed.version
  const runUrl = env.GITHUB_RUN_ID
    ? `https://github.com/${FORK_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
    : undefined
  const notes = buildReleaseNotes({
    version,
    commit,
    sha256: digest,
    lane,
    sourceTag,
    runUrl
  })
  const assets = readPublicationAssets({
    lane,
    directory: resolve(directory),
    tag,
    version,
    commit,
    sourceTag,
    evidence,
    installer
  })

  if (command === 'verify') {
    console.log(
      JSON.stringify(
        {
          tag,
          version,
          lane,
          commit,
          bytes,
          sha256: digest,
          assets: Object.keys(assets),
          notes
        },
        null,
        2
      )
    )
    return
  }

  await publish({
    api: getApi(),
    lane,
    tag,
    version,
    baseVersion,
    commit,
    bytes,
    digest,
    notes,
    sourceTag,
    installer,
    assets,
    selectedIdentity: env[PROMOTION_IDENTITY_ENV]
  })
}

async function readArtifactsExact(directory, commit) {
  const root = resolve(directory)
  const evidence = JSON.parse(readFileSync(join(root, FORK_EVIDENCE_NAME), 'utf8'))
  const installer = join(root, FORK_INSTALLER_NAME)
  const bytes = statSync(installer).size
  const digest = await sha256(createReadStream(installer))
  assertBuildEvidence({
    evidence,
    tag: evidence.tag,
    version: evidence.version,
    commit,
    sha256: digest,
    bytes
  })
  if (evidence.installerSignature !== 'NotSigned') {
    throw new Error('Only unsigned installers may be published by this pipeline.')
  }
  return { evidence, installer, bytes, sha256: digest }
}

/**
 * Build-side asset set: a keeps its single-exe manual contract, b generates and verifies
 * the manifest from the final installer bytes. No GitHub API call happens here.
 */
export function readPublicationAssets({
  lane,
  directory,
  tag,
  version,
  commit,
  sourceTag,
  evidence,
  installer
}) {
  if (lane === 'a') {
    return { [FORK_INSTALLER_NAME]: installer ?? join(directory, FORK_INSTALLER_NAME) }
  }
  const generated = buildStableManifestAssets({
    tag,
    version,
    commit,
    sourceTag,
    installer: readFileSync(installer ?? join(directory, FORK_INSTALLER_NAME)),
    releaseDate: evidence.releaseDate
  })
  const assets = {}
  for (const name of FORK_B_PUBLIC_ASSETS) {
    const path = join(directory, name)
    assets[name] = readFileSync(path)
  }
  const expected = generated.assets
  for (const name of FORK_B_PUBLIC_ASSETS) {
    if (!assets[name].equals(expected[name])) {
      throw new Error(
        `${name} does not match the manifest generated from the final installer bytes.`
      )
    }
  }
  verifyStableManifestAssets({
    assets,
    tag,
    version,
    commit,
    sourceTag,
    evidence
  })
  return Object.fromEntries(FORK_B_PUBLIC_ASSETS.map((name) => [name, join(directory, name)]))
}

async function publish({
  api,
  lane,
  tag,
  version,
  baseVersion,
  commit,
  bytes,
  digest,
  notes,
  sourceTag,
  installer,
  assets = { [FORK_INSTALLER_NAME]: installer },
  selectedIdentity
}) {
  const identity =
    selectedIdentity === undefined ? undefined : parsePromotionIdentity(selectedIdentity)
  let before = await api.listReleases()
  const existing = before.find((release) => release.tag_name === tag)
  if (existing) {
    assertReleaseIdentity(existing, { tag, commit, version, lane, sha256: digest, bytes })
    if (existing.draft === false) {
      if ((await resolveTagCommit(api, tag)) !== commit) {
        throw new Error(`Remote tag ${tag} changed after publication.`)
      }
      console.log(JSON.stringify({ tag, version, outcome: 'already-published', sha256: digest }))
      return
    }
  }
  if (lane === 'b') {
    if (!identity) {
      throw new Error('Missing trusted promotion identity from the plan outputs.')
    }
    const selected = before.find((release) => release.tag_name === sourceTag)
    const selectedCommit = await resolveTagCommit(api, sourceTag)
    const verified = Boolean(selected && selected.draft === false && selectedCommit === commit)
    assertPromotionSource({
      selected: { ...selected, tag_name: sourceTag },
      commit: selectedCommit,
      baseVersion,
      prereleaseVerified: verified
    })
    // a and b are repackaged from the same commit with different versions, so their bytes differ.
    assertSourceMatchesPlan({ selected, sourceTag, selectedCommit, identity })
    assertSourceProvenance({ selected, sourceTag, selectedCommit, api, digest })
  }

  // Reserve the tag before any release object exists; a duplicate CREATE fails instead of allocating two numbers.
  const reserved = await reserveTag(api, tag, commit)
  const release =
    existing ??
    (await api.createRelease({
      tag_name: tag,
      target_commitish: commit,
      name: tag,
      body: notes,
      draft: true,
      prerelease: lane === 'a',
      make_latest: 'false',
      generate_release_notes: false
    }))
  if (release.tag_name !== tag || release.draft !== true) {
    throw new Error(`Release ${tag} was not created as a draft.`)
  }
  await uploadMissingAssets(api, release, assets)
  let staged = await api.getRelease(release.id)
  const installerAsset = assertReleaseIdentity(staged, {
    tag,
    commit,
    version,
    lane,
    sha256: digest,
    bytes
  })
  if (staged.draft !== true) {
    throw new Error(`Release ${tag} was not staged as a draft.`)
  }
  await verifyDraftAssetContents(api, staged, installerAsset, { digest, bytes })
  assertUploadedAssetBytes(api, staged, assets, { digest, bytes })
  if ((await resolveTagCommit(api, tag)) !== commit) {
    throw new Error(`Remote tag ${tag} changed before publication.`)
  }
  // Re-read immediately before publication so a concurrent b release cannot win on a stale snapshot.
  // A newer public version is a hard stop for any b publication: GitHub's Latest is repository-wide,
  // so letting an older b publish later (even with make_latest:'false') could leave Latest stale or drifting.
  before = await api.listReleases()
  if (lane === 'b') {
    const newerPublished = before.some((release) => {
      const parsed = parseReleaseTag(release.tag_name)
      return (
        parsed &&
        parsed.lane === 'b' &&
        parsed.tag !== tag &&
        release.draft === false &&
        compareReleaseTags(parsed.tag, tag) > 0
      )
    })
    if (newerPublished) {
      throw new Error(
        `A newer b release than ${tag} was published concurrently; refusing to move Latest.`
      )
    }
  }
  if (lane === 'b') {
    const selected = before.find((release) => release.tag_name === sourceTag)
    const selectedCommit = await resolveTagCommit(api, sourceTag)
    assertSourceMatchesPlan({ selected, sourceTag, selectedCommit, identity })
  }
  const latest =
    lane === 'b' && shouldMarkLatest({ lane, baseVersion, tag, releases: before, sourceTag })
  staged = await api.updateRelease(release.id, {
    draft: false,
    prerelease: lane === 'a',
    make_latest: latest ? 'true' : 'false'
  })
  assertReleaseIdentity(staged, { tag, commit, version, lane, sha256: digest, bytes })
  if (staged.draft !== false) {
    throw new Error(`Release ${tag} is still a draft.`)
  }
  if ((await resolveTagCommit(api, tag)) !== commit) {
    throw new Error(`Remote tag ${tag} changed after publication.`)
  }
  console.log(
    JSON.stringify(
      {
        tag,
        version,
        lane,
        commit,
        sha256: digest,
        bytes,
        latest,
        reservedTag: reserved,
        promotedFrom: sourceTag ?? null,
        url: staged.html_url
      },
      null,
      2
    )
  )
}

/** The selected a release must be the exact tag/commit our notes and upstream read-back can attest. */
function assertSourceProvenance({ selected, sourceTag, selectedCommit, api, digest }) {
  if (!selected || selected.draft !== false || selected.prerelease !== true) {
    throw new Error(`Selected ${sourceTag} is not a published a prerelease.`)
  }
  const installers = (selected.assets ?? []).filter((asset) => asset.name === FORK_INSTALLER_NAME)
  if (installers.length !== 1 || installers[0].state !== 'uploaded') {
    throw new Error(`Selected ${sourceTag} has no single uploaded installer asset.`)
  }
  if (!installers[0].digest?.startsWith('sha256:') || installers[0].digest.slice(7) === digest) {
    throw new Error(`Selected ${sourceTag} installer evidence must be its own distinct digest.`)
  }
  if (selectedCommit !== selected.target_commitish) {
    throw new Error(`Selected ${sourceTag} tag commit differs from its release target.`)
  }
  const notes = typeof selected.body === 'string' ? selected.body : ''
  assertSourceNotesVersion(notes, sourceTag)
  for (const line of [
    `Source commit: ${selectedCommit}`,
    `Installer SHA-256: ${installers[0].digest.slice(7)}`
  ]) {
    if (!notes.split(/\r?\n/).includes(line)) {
      throw new Error(`Selected ${sourceTag} notes do not bind its own installer evidence.`)
    }
  }
  if (typeof api.verifySourceAsset === 'function') {
    api.verifySourceAsset(selected, installers[0])
  }
}

async function uploadMissingAssets(api, release, assets) {
  const uploaded = new Set((release.assets ?? []).map((asset) => asset.name))
  for (const [name, path] of Object.entries(assets)) {
    if (uploaded.has(name)) {
      continue
    }
    await api.uploadAsset(release.id, path, name)
  }
}

/** Re-read the uploaded bytes from the API boundary; metadata alone is not evidence of content. */
function assertUploadedAssetBytes(api, release, assets, { digest, bytes }) {
  if (typeof api.readAsset !== 'function') {
    return
  }
  for (const [name, path] of Object.entries(assets)) {
    const uploaded = (release.assets ?? []).find((asset) => asset.name === name)
    if (!uploaded) {
      throw new Error(`Release ${release.tag_name} is missing uploaded asset ${name}.`)
    }
    const observed = api.readAsset(release, uploaded, path)
    const expected = createHash('sha256').update(readFileSync(path)).digest('hex')
    if (observed !== expected) {
      throw new Error(`Release ${release.tag_name} asset ${name} read-back digest differs.`)
    }
    if (name === FORK_INSTALLER_NAME && (uploaded.size !== bytes || expected !== digest)) {
      throw new Error(
        `Release ${release.tag_name} installer read-back does not match build evidence.`
      )
    }
    if (name === FORK_MANIFEST_NAME) {
      // The manifest is generated from the final installer bytes; re-verify the read-back set.
      const rebuilt = Object.fromEntries(
        Object.keys(assets).map((assetName) => [assetName, readFileSync(assets[assetName])])
      )
      verifyStableManifestAssets({
        assets: rebuilt,
        tag: release.tag_name,
        version: release.tag_name.replace(/^v/, ''),
        commit: release.target_commitish,
        sourceTag: extractSourceTag(rebuilt[FORK_MANIFEST_NAME])
      })
    }
  }
}

function extractSourceTag(manifestBytes) {
  const match = /^\s*sourceTag:\s*(\S+)\s*$/m.exec(manifestBytes.toString('utf8'))
  return match?.[1]
}

/** A draft's untagged URL is only acceptable after the exact asset bytes prove the draft is the verified package. */
export async function verifyDraftAssetContents(api, release, asset, { digest, bytes }) {
  const hash = createHash('sha256')
  let seen = 0
  const total = await api.downloadReleaseAsset({ release, asset }, (chunk, running) => {
    hash.update(chunk)
    seen = running
  })
  const downloaded = typeof total === 'number' ? total : Buffer.from(total).length
  if (seen !== downloaded) {
    // An in-memory API without a body stream returns the whole asset instead.
    hash.update(Buffer.from(total))
    seen = downloaded
  }
  if (downloaded !== bytes || seen !== downloaded) {
    throw new Error(
      `Release ${release.tag_name} draft asset is ${downloaded} bytes, expected ${bytes}.`
    )
  }
  const actual = hash.digest('hex')
  if (actual !== digest) {
    throw new Error(`Release ${release.tag_name} draft asset digest does not match build evidence.`)
  }
  return { bytes: downloaded, sha256: actual }
}

async function reserveTag(api, tag, commit) {
  const current = await resolveTagCommit(api, tag)
  if (current === commit) {
    return 'existing'
  }
  if (current !== null) {
    throw new Error(`Remote tag ${tag} points at another commit.`)
  }
  await api.createTagRef(tag, commit)
  if ((await resolveTagCommit(api, tag)) !== commit) {
    throw new Error(`Remote tag ${tag} could not be reserved.`)
  }
  return 'created'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runReleaseCommand(process.argv.slice(2), process.env, createAuthorizedReleaseApi).catch(
    (error) => {
      console.error(error.message)
      process.exitCode = 1
    }
  )
}

export { publish, nextReleaseNumber, FORK_BUILD_TARGET }
