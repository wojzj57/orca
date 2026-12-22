// Pure handoff contract between the promotion workflow's package step and the offline build/manifest path.

import { parseReleaseTag } from './fork-release-policy.mjs'

const UTC_MILLIS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function fail(message) {
  throw new Error(message)
}

/**
 * Consumes only what the workflow step exports. A b build must not silently lose
 * the selected a tag, and an a build must not consume a promotion source.
 */
export function resolveBuildSourceTag({ tag, env }) {
  const parsed = parseReleaseTag(tag)
  if (!parsed) {
    fail(`Invalid build tag ${tag}.`)
  }
  const workflow = {
    tag: env.PACKAGE_TAG,
    commit: env.EXPECTED_COMMIT,
    sourceTag: env.SOURCE_TAG
  }
  if (parsed.lane === 'b') {
    if (!workflow.sourceTag) {
      fail('Promotion build is missing SOURCE_TAG from the workflow package step.')
    }
    const source = parseReleaseTag(workflow.sourceTag)
    if (!source || source.lane !== 'a' || source.baseVersion !== parsed.baseVersion) {
      fail(`Promotion source ${workflow.sourceTag} is not an a tag of ${parsed.baseVersion}.`)
    }
    return { ...workflow, lane: 'b', version: parsed.version, baseVersion: parsed.baseVersion }
  }
  if (workflow.sourceTag) {
    fail('An a build must not carry a promotion SOURCE_TAG.')
  }
  return { ...workflow, lane: 'a', version: parsed.version, baseVersion: parsed.baseVersion }
}

/** Accepts only a UTC millisecond ISO string that survives a YAML/JSON/Date round-trip. */
export function assertUtcReleaseDate(value) {
  if (
    typeof value !== 'string' ||
    !UTC_MILLIS_PATTERN.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  ) {
    fail('releaseDate must be a standard UTC ISO 8601 millisecond string.')
  }
  return value
}

/** The build writes these into dist/; the workflow uploads and the publisher re-reads the same names. */
export function buildAssetPaths(dist, assets, evidenceName) {
  return Object.fromEntries(
    [...assets, evidenceName].map((name) => [name, `${dist.replace(/[\\/]+$/, '')}/${name}`])
  )
}
