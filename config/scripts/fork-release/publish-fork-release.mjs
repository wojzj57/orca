#!/usr/bin/env node
// Real GitHub publication is gated behind an explicit, separate authorization flag. Every local run uses the simulator.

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

function dispatchAuthorization() {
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
}

async function main() {
  const [command, lane, baseVersion, commit, directory, sourceTag, ...extra] = process.argv.slice(2)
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
  const runUrl = process.env.GITHUB_RUN_ID
    ? `https://github.com/${FORK_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : undefined
  const notes = buildReleaseNotes({
    version,
    commit,
    sha256: digest,
    lane,
    sourceTag,
    runUrl
  })

  if (command === 'verify') {
    console.log(
      JSON.stringify({ tag, version, lane, commit, bytes, sha256: digest, notes }, null, 2)
    )
    return
  }

  dispatchAuthorization()
  const api = createReleaseApi({ token: process.env.GH_TOKEN })
  await publish({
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
    installer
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
  installer
}) {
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
    const selected = before.find((release) => release.tag_name === sourceTag)
    const selectedCommit = await resolveTagCommit(api, sourceTag)
    const verified = Boolean(selected && selected.draft === false && selectedCommit === commit)
    assertPromotionSource({
      selected: { ...selected, tag_name: sourceTag },
      commit: selectedCommit,
      baseVersion,
      prereleaseVerified: verified
    })
    if (selected.assets?.length !== 1 || selected.assets[0].digest !== `sha256:${digest}`) {
      throw new Error(`Selected ${sourceTag} installer evidence does not match this b package.`)
    }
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
  if (release.assets.length === 0) {
    await api.uploadAsset(release.id, installer)
  }
  let staged = await api.getRelease(release.id)
  const asset = assertReleaseIdentity(staged, {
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
  await verifyDraftAssetContents(api, staged, asset, { digest, bytes })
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
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

export { publish, nextReleaseNumber, FORK_BUILD_TARGET }
