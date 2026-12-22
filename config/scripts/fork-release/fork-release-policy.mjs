// Pure policy for the fork's Windows x64 NSIS releases. CI and the offline simulator call the same functions.

export const FORK_REPOSITORY = 'wojzj57/orca'
export const FORK_REPOSITORY_ID = '1473168722'
export const FORK_RELEASE_BRANCH = 'main'
export const FORK_INSTALLER_NAME = 'orca-windows-setup.exe'
export const FORK_EVIDENCE_NAME = 'windows-x64-build.json'
export const FORK_BUILD_TARGET = 'win32-x64-nsis'
export const FORK_MANIFEST_NAME = 'latest.yml'
export const FORK_SIGNATURE_NAME = 'latest.yml.sig'
export const FORK_CHECKSUMS_NAME = 'SHA256SUMS'
export const FORK_B_PUBLIC_ASSETS = [FORK_INSTALLER_NAME, FORK_MANIFEST_NAME, FORK_CHECKSUMS_NAME]
export const FORK_B_TRUSTED_ASSETS = [...FORK_B_PUBLIC_ASSETS, FORK_SIGNATURE_NAME]

const SHA_PATTERN = /^[a-f0-9]{40}$/
const HASH_PATTERN = /^[a-f0-9]{64}$/
const BASE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const TAG_PATTERN = /^v(\d+\.\d+\.\d+)-([ab])([1-9]\d*)$/

const DOCUMENTATION_ONLY_FILES = new Set([
  'README.md',
  'LICENSE',
  'AGENTS.md',
  'CLAUDE.md',
  'Agents.md',
  'Claude.md',
  '.github/CONTRIBUTING.md',
  '.github/pull_request_template.md',
  '.github/CODEOWNERS',
  '.github/SECURITY.md'
])

const DOCUMENTATION_ONLY_PREFIXES = ['docs/', '.github/ISSUE_TEMPLATE/', '.notes/']

// These trees are packaged into the installer, so their Markdown is a build input, not docs.
const PACKAGED_INPUT_PREFIXES = [
  'resources/skills/',
  'resources/plugins/',
  'resources/onboarding/',
  'resources/native-chat-visuals/',
  'skills/',
  'skill-guides/',
  'skill-stubs/'
]

function fail(message) {
  throw new Error(message)
}

export function isDocumentationOnlyPath(file) {
  if (typeof file !== 'string' || file.length === 0) {
    return false
  }
  if (PACKAGED_INPUT_PREFIXES.some((prefix) => file.startsWith(prefix))) {
    return false
  }
  return (
    DOCUMENTATION_ONLY_FILES.has(file) ||
    DOCUMENTATION_ONLY_PREFIXES.some((prefix) => file.startsWith(prefix)) ||
    /^README\.[^/]+\.md$/.test(file) ||
    /^(?:.*\/)?README\.[^/]+\.(?:md|mdx|txt)$/i.test(file)
  )
}

/** Empty or unreadable diffs fail closed as code changes. */
export function classifyPullRequestChanges(changedFiles) {
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) {
    return { documentationOnly: false, codePaths: [], documentationPaths: [] }
  }
  const documentationPaths = changedFiles.filter(isDocumentationOnlyPath)
  const codePaths = changedFiles.filter((file) => !isDocumentationOnlyPath(file))
  return {
    documentationOnly: codePaths.length === 0,
    codePaths,
    documentationPaths
  }
}

/** Pull-request events never receive a release-write token; only a merged PR on main counts. */
export function shouldBuildPrerelease({
  repository,
  eventName,
  action,
  merged,
  baseRef,
  baseRepository,
  prereleaseAllowed
}) {
  if (repository !== FORK_REPOSITORY || baseRepository !== FORK_REPOSITORY) {
    return false
  }
  if (eventName === 'workflow_dispatch') {
    return prereleaseAllowed === true
  }
  return (
    eventName === 'pull_request' &&
    action === 'closed' &&
    merged === true &&
    baseRef === FORK_RELEASE_BRANCH
  )
}

export function parseReleaseTag(tag) {
  const match = typeof tag === 'string' ? TAG_PATTERN.exec(tag) : null
  if (!match) {
    return null
  }
  return {
    tag,
    baseVersion: match[1],
    lane: match[2],
    number: Number(match[3]),
    version: `${match[1]}-${match[2]}${match[3]}`
  }
}

export function formatReleaseTag(baseVersion, lane, number) {
  if (!BASE_VERSION_PATTERN.test(baseVersion) || !['a', 'b'].includes(lane)) {
    fail(`Invalid release identity: ${baseVersion} ${lane} ${number}.`)
  }
  if (!Number.isSafeInteger(number) || number < 1) {
    fail(`Release number must be a positive integer, got ${number}.`)
  }
  return `v${baseVersion}-${lane}${number}`
}

/** Numeric lane ordering avoids lexicographic b10 < b9 mistakes. */
export function compareReleaseTags(left, right) {
  const a = parseReleaseTag(left)
  const b = parseReleaseTag(right)
  if (!a || !b) {
    fail(`Cannot compare non-release tags: ${left}, ${right}.`)
  }
  const baseA = a.baseVersion.split('.').map(Number)
  const baseB = b.baseVersion.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if (baseA[i] !== baseB[i]) {
      return baseA[i] - baseB[i]
    }
  }
  if (a.lane !== b.lane) {
    return a.lane === 'a' ? -1 : 1
  }
  return a.number - b.number
}

/** Next a number increments; the first promotion of a base version starts b1 and a different base resets to 1. */
export function nextReleaseNumber({ lane, baseVersion, releases }) {
  if (!['a', 'b'].includes(lane) || !BASE_VERSION_PATTERN.test(baseVersion)) {
    fail(`Invalid lane or base version: ${lane} ${baseVersion}.`)
  }
  const tags = (releases ?? [])
    .map((release) => parseReleaseTag(release.tag_name ?? release.tag))
    .filter((parsed) => parsed && parsed.baseVersion === baseVersion && parsed.lane === lane)
    .map((parsed) => parsed.number)
  return tags.length === 0 ? 1 : Math.max(...tags) + 1
}

export function assertEventContext({ repository, eventName, ref, serverUrl, apiUrl }) {
  if (repository !== FORK_REPOSITORY) {
    fail(`Refusing to act for repository "${repository}"; expected ${FORK_REPOSITORY}.`)
  }
  if (serverUrl !== 'https://github.com' || apiUrl !== 'https://api.github.com') {
    fail('Refusing to act outside the public GitHub host.')
  }
  if (!['workflow_dispatch', 'pull_request'].includes(eventName)) {
    fail(`Unsupported event "${eventName}".`)
  }
  if (eventName === 'workflow_dispatch' && ref !== `refs/heads/${FORK_RELEASE_BRANCH}`) {
    fail('Manual release dispatch must run from main.')
  }
}

/** A promotion must repackage the exact commit behind the selected, already-verified a release. */
export function assertPromotionSource({ selected, commit, baseVersion, prereleaseVerified }) {
  const parsed = parseReleaseTag(selected?.tag_name ?? selected?.tag)
  if (!parsed || parsed.lane !== 'a') {
    fail('The promotion source must be an a-series prerelease tag.')
  }
  if (!SHA_PATTERN.test(commit ?? '')) {
    fail('The promotion source must carry a full 40-character commit SHA.')
  }
  if (!BASE_VERSION_PATTERN.test(baseVersion)) {
    fail(`Invalid public base version "${baseVersion}".`)
  }
  if (parsed.baseVersion !== baseVersion) {
    fail(`Selected ${parsed.tag} does not match base version ${baseVersion}.`)
  }
  if (selected?.draft !== false) {
    fail('The selected a release is not published.')
  }
  if (selected?.prerelease !== true) {
    fail('The selected a release is not marked as a prerelease.')
  }
  if (prereleaseVerified !== true) {
    fail('The selected a release has no verified installer evidence.')
  }
  return { tag: parsed.tag, version: parsed.version, baseVersion: parsed.baseVersion, commit }
}

/** Latest is repository-wide: any published b of a higher public version outranks this one, whichever ran last. */
export function shouldMarkLatest({ lane, baseVersion, tag, releases, sourceTag }) {
  if (lane !== 'b' || !parseReleaseTag(tag)) {
    return false
  }
  const source = parseReleaseTag(sourceTag)
  if (!source || source.lane !== 'a' || source.baseVersion !== baseVersion) {
    return false
  }
  const newer = (releases ?? []).some((release) => {
    const parsed = parseReleaseTag(release.tag_name ?? release.tag)
    return (
      parsed &&
      parsed.lane === 'b' &&
      parsed.tag !== tag &&
      release.draft === false &&
      compareReleaseTags(parsed.tag, tag) > 0
    )
  })
  if (newer) {
    return false
  }
  return (releases ?? []).some((release) => {
    const parsed = parseReleaseTag(release.tag_name ?? release.tag)
    return (
      parsed && parsed.tag === sourceTag && release.draft === false && release.prerelease === true
    )
  })
}

/** A GitHub draft release has an untagged temporary URL until it is published. */
const UNTAGGED_DRAFT_SEGMENT = /^untagged-[a-f0-9]{20}$/
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/** GitHub redirects asset downloads to its release asset CDN; no other host may receive the follow-up. */
export function assertTrustedAssetRedirect(location) {
  let url
  try {
    url = new URL(location)
  } catch {
    fail('Release asset redirect target is malformed.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    fail('Release asset redirect target is not a plain HTTPS URL.')
  }
  const host = url.hostname.toLowerCase()
  const assetHosts = new Set([
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com'
  ])
  const canonicalPath = url.pathname.startsWith(`/${FORK_REPOSITORY}/releases/`)
  const assetPath = new RegExp(
    `^/github-production-release-asset/${FORK_REPOSITORY_ID}/[A-Za-z0-9._-]+$`
  ).test(url.pathname)
  if (
    !(host === 'github.com' && canonicalPath) &&
    !(assetHosts.has(host) && (canonicalPath || assetPath))
  ) {
    fail('Release asset redirect target is not a GitHub release asset location.')
  }
  return url
}

/** Trait of every release this pipeline owns; also used to reject foreign/malformed tags in lookups. */
export function assertReleaseIdentity(release, { tag, commit, version, lane, sha256, bytes }) {
  const parsed = parseReleaseTag(tag)
  if (!parsed || parsed.lane !== lane || parsed.version !== version) {
    fail(`Tag ${tag} does not match ${version} on the ${lane} lane.`)
  }
  if (!SHA_PATTERN.test(commit) || !HASH_PATTERN.test(sha256)) {
    fail('Release provenance requires a full commit SHA and SHA-256 digest.')
  }
  if (release.tag_name !== tag) {
    fail(`Release tag is "${release.tag_name}", expected "${tag}".`)
  }
  if (release.target_commitish !== commit) {
    fail(`Release ${tag} points at ${release.target_commitish}, expected ${commit}.`)
  }
  if (release.prerelease !== (lane === 'a')) {
    fail(`Release ${tag} has the wrong prerelease flag for its lane.`)
  }
  const body = typeof release.body === 'string' ? release.body : ''
  const expectedLines = [
    `Source commit: ${commit}`,
    `Installer SHA-256: ${sha256}`,
    `Windows x64 NSIS, unsigned`,
    `Public updates: disabled`
  ]
  for (const line of expectedLines) {
    if (!body.split(/\r?\n/).includes(line)) {
      fail(`Release ${tag} notes are missing "${line}".`)
    }
  }
  if (!Array.isArray(release.assets)) {
    fail(`Release ${tag} has no asset list.`)
  }
  const expected = lane === 'b' ? FORK_B_PUBLIC_ASSETS : [FORK_INSTALLER_NAME]
  const actual = release.assets.map((asset) => asset.name).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected.slice().sort())) {
    fail(`Release ${tag} does not carry the exact ${lane}-lane asset set.`)
  }
  for (const asset of release.assets) {
    if (asset.state !== 'uploaded') {
      fail(`Release ${tag} asset ${asset.name} is not uploaded.`)
    }
    const url =
      typeof asset.browser_download_url === 'string' ? new URL(asset.browser_download_url) : null
    if (!url || url.origin !== 'https://github.com') {
      fail(`Release ${tag} asset ${asset.name} has an unexpected public download URL.`)
    }
    const publicPath = `/${FORK_REPOSITORY}/releases/download/${tag}/${encodeURIComponent(asset.name)}`
    if (release.draft === true) {
      assertDraftAssetPath(release, asset, url, tag)
    } else if (url.pathname !== publicPath) {
      fail(`Release ${tag} asset ${asset.name} has an unexpected public download URL.`)
    }
  }
  const installer = release.assets.find((asset) => asset.name === FORK_INSTALLER_NAME)
  if (installer.size !== bytes || installer.digest !== `sha256:${sha256}`) {
    fail(`Release ${tag} installer size or digest differs from build evidence.`)
  }
  return installer
}

/** A draft's temporary URL must be its own untagged segment and point at this exact asset name. */
function assertDraftAssetPath(release, asset, url, tag) {
  const parts = /^\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname)
  if (
    !parts ||
    parts[1] !== FORK_REPOSITORY ||
    parts[3] !== encodeURIComponent(asset.name) ||
    !UNTAGGED_DRAFT_SEGMENT.test(parts[2])
  ) {
    fail(`Release ${tag} asset ${asset.name} has an unexpected draft download URL.`)
  }
  const html = typeof release.html_url === 'string' ? new URL(release.html_url) : null
  if (
    !html ||
    html.origin !== 'https://github.com' ||
    html.pathname !== `/${FORK_REPOSITORY}/releases/tag/${parts[2]}`
  ) {
    fail(`Release ${tag} draft URL does not match the release.`)
  }
  assertDraftAssetApiBinding(release, asset)
}

/** Every draft asset is bound to this release through its own GitHub API URL. */
function assertDraftAssetApiBinding(release, asset) {
  const assetUrl = typeof asset.url === 'string' ? new URL(asset.url) : null
  const assetId = typeof asset.id === 'number' || typeof asset.id === 'string' ? asset.id : null
  if (
    !assetUrl ||
    assetUrl.origin !== 'https://api.github.com' ||
    assetUrl.pathname !== `/repos/${FORK_REPOSITORY}/releases/assets/${assetId}` ||
    release.id == null ||
    typeof release.url !== 'string' ||
    release.url !== `https://api.github.com/repos/${FORK_REPOSITORY}/releases/${release.id}`
  ) {
    fail(
      `Release ${release.tag_name} asset is not bound to this release on the GitHub API (${asset.name}).`
    )
  }
}

/** Only a draft of this release may use the untagged URL, and only for its own asset. */
export function assertDraftAssetLocation(release, installer, url, tag) {
  const parts = /^\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname)
  if (
    !parts ||
    parts[1] !== FORK_REPOSITORY ||
    parts[3] !== FORK_INSTALLER_NAME ||
    !UNTAGGED_DRAFT_SEGMENT.test(parts[2])
  ) {
    fail(`Release ${tag} has an unexpected draft download URL.`)
  }
  const html = typeof release.html_url === 'string' ? new URL(release.html_url) : null
  if (
    !html ||
    html.origin !== 'https://github.com' ||
    html.pathname !== `/${FORK_REPOSITORY}/releases/tag/${parts[2]}`
  ) {
    fail(`Release ${tag} draft URL does not match the release.`)
  }
  const assetUrl = typeof installer.url === 'string' ? new URL(installer.url) : null
  const assetId =
    typeof installer.id === 'number' || typeof installer.id === 'string' ? installer.id : null
  if (
    !assetUrl ||
    assetUrl.origin !== 'https://api.github.com' ||
    assetUrl.pathname !== `/repos/${FORK_REPOSITORY}/releases/assets/${assetId}` ||
    release.id == null ||
    typeof release.url !== 'string' ||
    release.url !== `https://api.github.com/repos/${FORK_REPOSITORY}/releases/${release.id}`
  ) {
    fail(`Release ${tag} asset is not bound to this release on the GitHub API.`)
  }
  return { assetId, assetUrl, untagged: parts[2] }
}

export function assertBuildEvidence({ evidence, tag, version, commit, sha256, bytes }) {
  const parsed = parseReleaseTag(tag)
  if (!parsed || parsed.version !== version) {
    fail(`Tag ${tag} does not match version ${version}.`)
  }
  if (!SHA_PATTERN.test(commit) || !HASH_PATTERN.test(sha256)) {
    fail('Build evidence requires a full commit SHA and SHA-256 digest.')
  }
  if (!evidence || typeof evidence !== 'object') {
    fail('Missing build evidence.')
  }
  if (
    evidence.tag !== tag ||
    evidence.version !== version ||
    evidence.commit !== commit ||
    evidence.target !== FORK_BUILD_TARGET ||
    evidence.file !== FORK_INSTALLER_NAME ||
    evidence.bytes !== bytes ||
    evidence.sha256 !== sha256
  ) {
    fail('Build evidence does not match the tag, version, commit, or installer.')
  }
  if (!Number.isSafeInteger(evidence.bytes) || evidence.bytes <= 0) {
    fail('Build evidence has an invalid installer size.')
  }
  if (evidence.installerSignature !== 'NotSigned' && evidence.installerSignature !== 'Unknown') {
    fail(`Unsigned-only policy forbids installer signature status ${evidence.installerSignature}.`)
  }
  return evidence
}

export function buildReleaseNotes({ version, commit, sha256, lane, sourceTag, runUrl }) {
  const lines = [
    lane === 'a'
      ? `Windows x64 NSIS prerelease ${version} (a-series, public prerelease).`
      : `Windows x64 NSIS release ${version} repackaged from ${sourceTag}.`,
    '',
    `Source commit: ${commit}`,
    `Installer SHA-256: ${sha256}`,
    `Windows x64 NSIS, unsigned`,
    `Public updates: disabled`,
    `Install manually from the asset below; no automatic update feed is provided.`,
    ...(sourceTag ? [`Promoted from: ${sourceTag}`] : []),
    ...(runUrl ? [`Build run: ${runUrl}`] : [])
  ]
  return lines.join('\n')
}

/** Read-only GitHub API shape used by the offline simulator and the CI publisher. */
export function createReleaseApi({
  fetchImpl = fetch,
  blobFactory,
  token,
  repository = FORK_REPOSITORY
} = {}) {
  if (!token) {
    fail('A GitHub token is required for release API calls.')
  }
  async function request(path, { method = 'GET', body, allowMissing = false } = {}) {
    const response = await fetchImpl(`https://api.github.com/repos/${repository}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    if (allowMissing && response.status === 404) {
      return null
    }
    if (!response.ok) {
      fail(
        `GitHub API ${method} ${path} failed (${response.status}): ${(await response.text()).slice(0, 300)}`
      )
    }
    return response.json()
  }
  return {
    listReleases: async () => {
      const releases = []
      for (let page = 1; ; page += 1) {
        const batch = await request(`/releases?per_page=100&page=${page}`)
        if (!Array.isArray(batch)) {
          fail('GitHub returned an invalid releases list.')
        }
        releases.push(...batch)
        if (batch.length < 100) {
          return releases
        }
      }
    },
    getRelease: (id) => request(`/releases/${id}`),
    createRelease: (body) => request('/releases', { method: 'POST', body }),
    updateRelease: (id, body) => request(`/releases/${id}`, { method: 'PATCH', body }),
    getTagRef: (tag) => request(`/git/ref/tags/${encodeURIComponent(tag)}`, { allowMissing: true }),
    createTagRef: (tag, sha) =>
      request('/git/refs', { method: 'POST', body: { ref: `refs/tags/${tag}`, sha } }),
    getTagObject: (sha) => request(`/git/tags/${sha}`),
    // First hop is the asset's own api.github.com URL; GitHub may answer 200 or 302 (documented).
    downloadReleaseAsset: async ({ release, asset }, onChunk) => {
      const { assetUrl } = assertDraftAssetLocation(
        release,
        asset,
        new URL(asset.browser_download_url),
        release.tag_name
      )
      const first = await fetchImpl(assetUrl.href, {
        method: 'GET',
        headers: {
          Accept: 'application/octet-stream',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28'
        },
        redirect: 'manual'
      })
      let response = first
      if (REDIRECT_STATUSES.has(first.status)) {
        // Never forward Authorization, cookies or other hop headers to the redirect target.
        const target = assertTrustedAssetRedirect(first.headers.get('location'))
        try {
          response = await fetchImpl(target.href, {
            method: 'GET',
            headers: { Accept: 'application/octet-stream' },
            redirect: 'error'
          })
        } catch {
          fail('Release asset redirect could not be followed safely.')
        }
      }
      if (!response.ok) {
        fail(`Release asset download failed (${response.status}).`)
      }
      if (typeof onChunk !== 'function' || response.body === undefined || response.body === null) {
        return response.arrayBuffer()
      }
      let total = 0
      for await (const chunk of response.body) {
        const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk)
        total += bytes.length
        onChunk(bytes, total)
      }
      return total
    },
    uploadAsset: async (releaseId, installer, name = FORK_INSTALLER_NAME) => {
      const blob = blobFactory
        ? await blobFactory(installer)
        : await import('node:fs').then(({ openAsBlob }) => openAsBlob(installer))
      const response = await fetchImpl(
        `https://uploads.github.com/repos/${repository}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/octet-stream',
            'X-GitHub-Api-Version': '2022-11-28'
          },
          body: blob
        }
      )
      if (!response.ok) {
        fail(
          `Release asset upload failed (${response.status}): ${(await response.text()).slice(0, 300)}`
        )
      }
      return response.json()
    }
  }
}

export async function resolveTagCommit(api, tag) {
  const ref = await api.getTagRef(tag)
  if (!ref) {
    return null
  }
  if (ref.ref !== `refs/tags/${tag}` || !SHA_PATTERN.test(ref.object?.sha ?? '')) {
    fail(`Unexpected remote tag object for ${tag}.`)
  }
  if (ref.object.type === 'commit') {
    return ref.object.sha
  }
  if (ref.object.type !== 'tag') {
    fail(`Unsupported remote tag object for ${tag}.`)
  }
  const object = await api.getTagObject(ref.object.sha)
  if (
    object.sha !== ref.object.sha ||
    object.object?.type !== 'commit' ||
    !SHA_PATTERN.test(object.object.sha)
  ) {
    fail(`Remote tag ${tag} must point directly to a commit.`)
  }
  return object.object.sha
}
