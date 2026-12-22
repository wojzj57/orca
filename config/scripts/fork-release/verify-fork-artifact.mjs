#!/usr/bin/env node
// Offline verification of a packaged Windows x64 NSIS artifact, its evidence and the update manifest.

import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_BUILD_TARGET,
  FORK_EVIDENCE_NAME,
  FORK_INSTALLER_NAME,
  assertBuildEvidence,
  parseReleaseTag
} from './fork-release-policy.mjs'
import { FORK_MANIFEST_NAME, verifyStableManifestAssets } from './fork-stable-manifest.mjs'

const SHA_PATTERN = /^[a-f0-9]{40}$/
const HASH_PATTERN = /^[a-f0-9]{64}$/
const USAGE = 'Usage: node verify-fork-artifact.mjs <dir> <tag> <version> <commit> [source-tag]'

export async function verifyForkArtifact(directory, tag, version, commit, sourceTag) {
  const parsed = parseReleaseTag(tag)
  if (
    !parsed ||
    parsed.version !== version ||
    !SHA_PATTERN.test(commit) ||
    (parsed.lane === 'b' && !sourceTag)
  ) {
    throw new Error(USAGE)
  }
  const root = resolve(directory)
  const evidence = JSON.parse(readFileSync(join(root, FORK_EVIDENCE_NAME), 'utf8'))
  const installer = join(root, FORK_INSTALLER_NAME)
  const bytes = statSync(installer).size
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(installer)) {
    hash.update(chunk)
  }
  const digest = hash.digest('hex')
  if (!HASH_PATTERN.test(digest)) {
    throw new Error('Could not compute installer SHA-256.')
  }
  assertBuildEvidence({ evidence, tag, version, commit, sha256: digest, bytes })
  if (evidence.installerSignature !== 'NotSigned' || evidence.appSignature !== 'NotSigned') {
    throw new Error('Both installer and packaged app must be unsigned.')
  }
  if (evidence.architecture !== 'x64' || evidence.publicUpdates !== 'disabled') {
    throw new Error('Evidence must record x64 architecture and disabled public updates.')
  }
  const files = readdirSync(root)
  if (files.some((file) => /arm64|-mac|-linux|dmg|AppImage/i.test(file))) {
    throw new Error(`Unexpected non-x64/NSIS artifact: ${files.join(', ')}`)
  }
  if (parsed.lane === 'a') {
    if (files.includes(FORK_MANIFEST_NAME)) {
      throw new Error('The legacy single-exe lane must not ship a public update manifest.')
    }
  } else {
    const assets = Object.fromEntries(
      FORK_B_PUBLIC_ASSETS.map((name) => [name, readFileSync(join(root, name))])
    )
    verifyStableManifestAssets({ assets, tag, version, commit, sourceTag, evidence })
  }
  return {
    tag,
    version,
    commit,
    bytes,
    sha256: digest,
    target: FORK_BUILD_TARGET,
    installerSignature: evidence.installerSignature,
    appSignature: evidence.appSignature,
    publicUpdates: evidence.publicUpdates,
    updateFeed: evidence.updateFeed
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyForkArtifact(...process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
}
