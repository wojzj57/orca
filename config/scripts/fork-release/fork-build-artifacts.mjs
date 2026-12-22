// Pure handoff between the packaging dist/ tree and the upload/verify/publish asset set.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_EVIDENCE_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME
} from './fork-release-policy.mjs'
import { buildStableManifestAssets, verifyStableManifestAssets } from './fork-stable-manifest.mjs'

// electron-builder emits a channel yml per NSIS build; it is a normal builder byproduct.
const BUILDER_CHANNEL_YML = /^[ab]\d+\.yml$/

function fail(message) {
  throw new Error(message)
}

/** Builder channel yml files stay in dist/ but are never a trusted v1 manifest or a release asset. */
export function collectBuilderChannelManifests(files) {
  return files.filter((name) => BUILDER_CHANNEL_YML.test(name)).sort()
}

export function isTrustedManifestName(name) {
  return name === FORK_MANIFEST_NAME
}

/** Only exact lane-specific names are uploaded; no wildcard from dist/ can promote a byproduct. */
export function collectUploadNames(lane) {
  return lane === 'b'
    ? [...FORK_B_PUBLIC_ASSETS, FORK_EVIDENCE_NAME]
    : [FORK_INSTALLER_NAME, FORK_EVIDENCE_NAME]
}

/** Checks the builder's own output before the v1 manifest is generated from final installer bytes. */
export function assertBuilderOutput(files, { lane }) {
  if (!files.includes(FORK_INSTALLER_NAME)) {
    fail(`Build dist/ is missing ${FORK_INSTALLER_NAME}.`)
  }
  if (lane === 'a' && files.includes(FORK_MANIFEST_NAME)) {
    fail('An a build must not ship a public update manifest.')
  }
  for (const name of collectBuilderChannelManifests(files)) {
    if (isTrustedManifestName(name)) {
      fail('A builder channel yml must never be named latest.yml.')
    }
  }
  return files
}

/** Checks the finished dist/ tree after generation; evidence is internal and never a Release asset. */
export function assertBuildArtifactTree(files, { lane }) {
  assertBuilderOutput(files, { lane })
  const upload = collectUploadNames(lane)
  for (const name of upload) {
    if (name !== FORK_EVIDENCE_NAME && !files.includes(name)) {
      fail(`Build dist/ is missing ${name}.`)
    }
  }
  const release = upload.filter((name) => name !== FORK_EVIDENCE_NAME)
  for (const name of collectBuilderChannelManifests(files)) {
    if (release.includes(name)) {
      fail(`Builder channel yml ${name} must not be uploaded or published.`)
    }
  }
  return files
}

/** Writes the v1 b assets from the final installer bytes; evidence stays an internal build input. */
export function writeBuildManifestAssets({
  dist,
  lane,
  tag,
  version,
  commit,
  sourceTag,
  releaseDate,
  write,
  read = readFileSync
}) {
  if (lane !== 'b') {
    return []
  }
  const installer = read(join(dist, FORK_INSTALLER_NAME))
  const { assets } = buildStableManifestAssets({
    tag,
    version,
    commit,
    sourceTag,
    installer,
    releaseDate
  })
  for (const name of FORK_B_PUBLIC_ASSETS) {
    if (name !== FORK_INSTALLER_NAME) {
      write(join(dist, name), assets[name])
    }
  }
  verifyStableManifestAssets({
    assets,
    tag,
    version,
    commit,
    sourceTag
  })
  return FORK_B_PUBLIC_ASSETS.filter((name) => name !== FORK_INSTALLER_NAME)
}
