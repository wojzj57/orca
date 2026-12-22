// Pure identity handoff between the promotion plan and the publication stage.

import { FORK_INSTALLER_NAME, parseReleaseTag } from './fork-release-policy.mjs'

const SHA_PATTERN = /^[a-f0-9]{40}$/
const HASH_PATTERN = /^[a-f0-9]{64}$/
const IDENTITY_FIELDS = ['sourceTag', 'commit', 'releaseId', 'assetId', 'assetSize', 'assetSha256']
export const PROMOTION_IDENTITY_ENV = 'ORCA_FORK_PROMOTION_IDENTITY'

function fail(message) {
  throw new Error(message)
}

/** Plan output is a single exact JSON object; never assembled from unchecked shell fragments. */
export function buildPromotionIdentity({ selected, asset, sourceTag, commit }) {
  const parsed = parseReleaseTag(sourceTag)
  if (!parsed || parsed.lane !== 'a' || !SHA_PATTERN.test(commit ?? '')) {
    fail('Promotion identity needs a verified a tag and a full commit SHA.')
  }
  if (
    !selected ||
    selected.tag_name !== sourceTag ||
    selected.draft !== false ||
    selected.prerelease !== true
  ) {
    fail('Promotion identity needs the selected published a release.')
  }
  if (!asset || asset.name !== FORK_INSTALLER_NAME || asset.state !== 'uploaded') {
    fail('Promotion identity needs the single uploaded installer asset.')
  }
  if ((typeof asset.id !== 'string' && typeof asset.id !== 'number') || asset.id === '') {
    fail('Promotion identity needs the selected asset id.')
  }
  if (!Number.isSafeInteger(asset.size) || asset.size <= 0) {
    fail('Promotion identity needs a valid installer size.')
  }
  if (typeof asset.digest !== 'string' || !asset.digest.startsWith('sha256:')) {
    fail('Promotion identity needs a sha256 asset digest.')
  }
  const sha256 = asset.digest.slice(7)
  if (!HASH_PATTERN.test(sha256)) {
    fail('Promotion identity needs a full SHA-256 digest.')
  }
  return {
    sourceTag,
    commit,
    releaseId: selected.id,
    assetId: asset.id,
    assetSize: asset.size,
    assetSha256: sha256
  }
}

export function serializePromotionIdentity(identity) {
  return JSON.stringify(assertPromotionIdentity(identity))
}

function parsePromotionIdentityString(value) {
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    fail('Trusted promotion identity is not valid JSON.')
  }
  return assertPromotionIdentity(parsed)
}

export function parsePromotionIdentity(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('Missing trusted promotion identity from the plan outputs.')
  }
  return assertPromotionIdentity(value)
}

/** Accepts only the exact fields the plan could have observed; no extra or missing key. */
export function assertPromotionIdentity(value) {
  const identity = typeof value === 'string' ? parsePromotionIdentityString(value) : value
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) {
    fail('Promotion identity must be a JSON object.')
  }
  const keys = Object.keys(identity)
  if (
    keys.length !== IDENTITY_FIELDS.length ||
    IDENTITY_FIELDS.some((key) => !keys.includes(key))
  ) {
    fail('Promotion identity must contain exactly the plan-observed fields.')
  }
  const parsed = parseReleaseTag(identity.sourceTag)
  if (!parsed || parsed.lane !== 'a' || !SHA_PATTERN.test(identity.commit)) {
    fail('Promotion identity has an invalid a tag or commit.')
  }
  if (
    (typeof identity.releaseId !== 'string' && typeof identity.releaseId !== 'number') ||
    identity.releaseId === '' ||
    (typeof identity.assetId !== 'string' && typeof identity.assetId !== 'number') ||
    identity.assetId === ''
  ) {
    fail('Promotion identity has invalid release or asset ids.')
  }
  if (!Number.isSafeInteger(identity.assetSize) || identity.assetSize <= 0) {
    fail('Promotion identity has an invalid installer size.')
  }
  if (!HASH_PATTERN.test(identity.assetSha256)) {
    fail('Promotion identity has an invalid SHA-256 digest.')
  }
  return identity
}

/** a notes declare their version on the first line; older notes may omit that exact line. */
export function assertSourceNotesVersion(notes, sourceTag) {
  const parsed = parseReleaseTag(sourceTag)
  if (!parsed || parsed.lane !== 'a') {
    fail('Source notes version needs an a tag.')
  }
  const lines = typeof notes === 'string' ? notes.split(/\r?\n/) : []
  const versionLine = lines.find((line) => line.startsWith('Windows x64 NSIS prerelease '))
  if (versionLine !== undefined) {
    const expected = `Windows x64 NSIS prerelease ${parsed.version} (a-series, public prerelease).`
    if (versionLine !== expected) {
      fail(`Selected ${sourceTag} notes declare a different version than the tag.`)
    }
  }
  return lines
}

/** Re-reads the same source and compares every plan-observed field before any write. */
export function assertSourceMatchesPlan({ selected, sourceTag, selectedCommit, identity }) {
  const plan = assertPromotionIdentity(identity)
  if (plan.sourceTag !== sourceTag || plan.commit !== selectedCommit) {
    fail('Trusted promotion identity does not match the requested source tag and commit.')
  }
  if (!selected || selected.tag_name !== sourceTag || selected.id !== plan.releaseId) {
    fail(`Selected ${sourceTag} release identity changed after the plan.`)
  }
  const installers = (selected.assets ?? []).filter((asset) => asset.name === FORK_INSTALLER_NAME)
  if (installers.length !== 1 || installers[0].state !== 'uploaded') {
    fail(`Selected ${sourceTag} has no single uploaded installer asset.`)
  }
  const [installer] = installers
  if (
    installer.id !== plan.assetId ||
    installer.size !== plan.assetSize ||
    installer.digest !== `sha256:${plan.assetSha256}`
  ) {
    fail(`Selected ${sourceTag} installer identity changed after the plan.`)
  }
  assertSourceNotesVersion(selected.body, sourceTag)
  return { selected, installer, plan }
}
