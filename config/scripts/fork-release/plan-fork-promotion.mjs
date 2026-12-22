#!/usr/bin/env node
// Resolves the exact commit behind a selected a release and reserves a b number from the release list.

import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  assertPromotionSource,
  createReleaseApi,
  formatReleaseTag,
  nextReleaseNumber,
  parseReleaseTag,
  resolveTagCommit
} from './fork-release-policy.mjs'
import { buildPromotionIdentity, serializePromotionIdentity } from './fork-promotion-identity.mjs'

const SHA_PATTERN = /^[a-f0-9]{40}$/

export function output(name, value) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
  }
  process.stdout.write(`${name}=${value}\n`)
}

export async function planPromotion({ env = process.env, api } = {}) {
  const sourceTag = env.SOURCE_TAG
  const parsed = parseReleaseTag(sourceTag)
  if (!parsed || parsed.lane !== 'a') {
    throw new Error('The promotion source must be a v<base>-aN tag.')
  }
  if (!api) {
    throw new Error('Release listing is required to resolve the selected a release.')
  }
  const releases = await api.listReleases()
  const selected = releases.find((release) => release.tag_name === sourceTag)
  const commit = await resolveTagCommit(api, sourceTag)
  if (!SHA_PATTERN.test(commit ?? '')) {
    throw new Error(`No published commit found for ${sourceTag}.`)
  }
  const asset = selected?.assets?.find((item) => item.name === 'orca-windows-setup.exe')
  const verified = Boolean(
    selected && selected.draft === false && asset?.digest?.startsWith('sha256:')
  )
  assertPromotionSource({
    selected: { ...selected, tag_name: sourceTag },
    commit,
    baseVersion: parsed.baseVersion,
    prereleaseVerified: verified
  })
  const number = nextReleaseNumber({ lane: 'b', baseVersion: parsed.baseVersion, releases })
  const tag = formatReleaseTag(parsed.baseVersion, 'b', number)
  const identity = buildPromotionIdentity({ selected, asset, sourceTag, commit })
  return {
    sourceTag,
    commit,
    baseVersion: parsed.baseVersion,
    tag,
    version: `${parsed.baseVersion}-b${number}`,
    selectedDigest: asset.digest,
    selectedIdentity: serializePromotionIdentity(identity)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = createReleaseApi({ token: process.env.GH_TOKEN })
  planPromotion({ api })
    .then((plan) => {
      const outputs = {
        commit: plan.commit,
        tag: plan.tag,
        version: plan.version,
        base_version: plan.baseVersion,
        source_tag: plan.sourceTag,
        selected_identity: plan.selectedIdentity
      }
      for (const [key, value] of Object.entries(outputs)) {
        output(key, value)
      }
    })
    .catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
}
