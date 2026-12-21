#!/usr/bin/env node
// Offline GitHub release simulator: in-memory API only, never calls fetch or creates real Git refs.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { publish } from './publish-fork-release.mjs'
import {
  FORK_EVIDENCE_NAME,
  FORK_INSTALLER_NAME,
  FORK_REPOSITORY,
  assertBuildEvidence,
  assertPromotionSource,
  buildReleaseNotes,
  compareReleaseTags,
  createReleaseApi,
  formatReleaseTag,
  nextReleaseNumber,
  parseReleaseTag,
  resolveTagCommit,
  shouldMarkLatest
} from './fork-release-policy.mjs'

const SHA_PATTERN = /^[a-f0-9]{40}$/

export function createSimulatedApi({ scenario = 'happy', runId = 'local-sim' } = {}) {
  const state = {
    scenario,
    runId,
    releases: [],
    tags: {},
    assets: {},
    uploads: [],
    patches: [],
    tagCreates: [],
    releaseCreates: [],
    downloadChecks: [],
    assetDownloads: [],
    errors: []
  }
  const api = createReleaseApi({
    fetchImpl: simulatedFetch,
    blobFactory: async (installer) => new Blob([readFileSync(installer)]),
    token: 'simulated-token'
  })
  return { api, state }

  function json(status, body) {
    return {
      status,
      ok: status >= 200 && status < 300,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
    }
  }

  function simulatedFetch(url, options = {}) {
    const parsed = new URL(url)
    if (parsed.origin === 'https://uploads.github.com') {
      return simulateUpload(parsed, options)
    }
    if (parsed.origin !== 'https://api.github.com') {
      throw new Error(`Simulator refuses non-GitHub host ${parsed.origin}`)
    }
    const prefix = `/repos/${FORK_REPOSITORY}`
    if (!parsed.pathname.startsWith(prefix)) {
      return json(404, { message: 'Not Found' })
    }
    const path = parsed.pathname.slice(prefix.length)
    const method = options.method ?? 'GET'
    const body = options.body === undefined ? undefined : JSON.parse(options.body)
    if (state.scenario === 'api-failure' && method !== 'GET') {
      state.errors.push({ path, method, reason: 'api-failure' })
      return json(503, { message: 'Simulated transient API failure' })
    }
    if (method === 'GET' && path === '/releases') {
      const page = Number(parsed.searchParams.get('page') ?? 1)
      return json(200, state.releases.slice((page - 1) * 100, page * 100))
    }
    if (method === 'POST' && path === '/releases') {
      if (state.releases.some((release) => release.tag_name === body.tag_name)) {
        state.errors.push({ path, method, reason: 'duplicate-release' })
        return json(422, { message: 'Release already exists' })
      }
      // GitHub gives a draft an untagged temporary URL until publication.
      const untagged = `untagged-${createHash('sha256').update(`${body.tag_name}:${state.releases.length}`).digest('hex').slice(0, 20)}`
      const release = {
        id: state.releases.length + 1,
        tag_name: body.tag_name,
        target_commitish: body.target_commitish,
        name: body.name,
        body: body.body,
        draft: body.draft,
        prerelease: body.prerelease,
        make_latest: body.make_latest,
        html_url: `https://github.com/${FORK_REPOSITORY}/releases/tag/${untagged}`,
        url: `https://api.github.com/repos/${FORK_REPOSITORY}/releases/${state.releases.length + 1}`,
        assets: []
      }
      state.releases.push(release)
      state.releaseCreates.push({ tag: body.tag_name, commit: body.target_commitish })
      return json(201, structuredClone(release))
    }
    const releaseMatch = /^\/releases\/(\d+)$/.exec(path)
    if (releaseMatch) {
      const release = state.releases.find((item) => item.id === Number(releaseMatch[1]))
      if (!release) {
        return json(404, { message: 'Not Found' })
      }
      if (method === 'GET') {
        return json(200, structuredClone(release))
      }
      if (method === 'PATCH') {
        state.patches.push({ tag: release.tag_name, body })
        if ('draft' in body) {
          release.draft = body.draft
        }
        if ('prerelease' in body) {
          release.prerelease = body.prerelease
        }
        if ('make_latest' in body) {
          release.make_latest = body.make_latest
        }
        if (body.draft === false) {
          release.html_url = `https://github.com/${FORK_REPOSITORY}/releases/tag/${release.tag_name}`
          for (const asset of release.assets) {
            asset.browser_download_url = `https://github.com/${FORK_REPOSITORY}/releases/download/${release.tag_name}/${asset.name}`
          }
        }
        return json(200, structuredClone(release))
      }
    }
    const assetMatch = /^\/releases\/assets\/(\S+)$/.exec(path)
    if (assetMatch && method === 'GET') {
      return simulateAssetDownload(assetMatch[1], options)
    }
    if (method === 'POST' && path === '/git/refs') {
      if (state.tags[body.ref]) {
        state.errors.push({ path, method, reason: 'duplicate-tag' })
        return json(422, { message: 'Reference already exists' })
      }
      if (!SHA_PATTERN.test(body.sha)) {
        state.errors.push({ path, method, reason: 'invalid-tag-sha' })
        return json(422, { message: 'Invalid SHA' })
      }
      state.tags[body.ref] = { ref: body.ref, object: { type: 'commit', sha: body.sha } }
      state.tagCreates.push({ tag: body.ref.replace('refs/tags/', ''), sha: body.sha })
      return json(201, state.tags[body.ref])
    }
    const refMatch = /^\/git\/ref\/tags\/(.+)$/.exec(path)
    if (refMatch && method === 'GET') {
      const tag = decodeURIComponent(refMatch[1])
      return state.tags[`refs/tags/${tag}`]
        ? json(200, state.tags[`refs/tags/${tag}`])
        : json(404, { message: 'Not Found' })
    }
    const objectMatch = /^\/git\/tags\/([a-f0-9]{40})$/.exec(path)
    if (objectMatch && method === 'GET') {
      return json(404, { message: 'Annotated tags are unsupported in the simulator' })
    }
    return json(404, { message: 'Not Found' })
  }

  function simulateUpload(parsed, options) {
    const match = /^\/repos\/wojzj57\/orca\/releases\/(\d+)\/assets$/.exec(parsed.pathname)
    if (!match) {
      return json(404, { message: 'Not Found' })
    }
    const release = state.releases.find((item) => item.id === Number(match[1]))
    if (!release) {
      return json(404, { message: 'Not Found' })
    }
    const name = parsed.searchParams.get('name')
    if (name !== FORK_INSTALLER_NAME) {
      state.errors.push({ path: parsed.pathname, method: 'POST', reason: 'unexpected-asset-name' })
      return json(422, { message: 'Unexpected asset name' })
    }
    const content = options.body
    if (!content || typeof content.arrayBuffer !== 'function') {
      return json(422, { message: 'Missing asset body' })
    }
    return (async () => {
      const buffer = Buffer.from(await content.arrayBuffer())
      const digest = createHash('sha256').update(buffer).digest('hex')
      const untagged = release.html_url.split('/').at(-1)
      const asset = {
        id: `sim-asset-${state.uploads.length + 1}`,
        name,
        state: 'uploaded',
        size: buffer.length,
        digest: `sha256:${digest}`,
        url: `https://api.github.com/repos/${FORK_REPOSITORY}/releases/assets/sim-asset-${state.uploads.length + 1}`,
        browser_download_url: `https://github.com/${FORK_REPOSITORY}/releases/download/${untagged}/${name}`
      }
      state.assets[release.tag_name] = { sha256: digest, bytes: buffer.length, buffer }
      state.uploads.push({ tag: release.tag_name, ...asset })
      release.assets = [asset]
      state.downloadChecks.push({ tag: release.tag_name, sha256: digest, bytes: buffer.length })
      return json(201, asset)
    })()
  }

  function simulateAssetDownload(assetId, options) {
    if (options.headers?.Accept !== 'application/octet-stream') {
      return json(415, { message: 'Asset download requires octet-stream' })
    }
    const upload = state.uploads.find((item) => item.id === assetId)
    const stored = upload ? state.assets[upload.tag] : null
    if (!stored) {
      return json(404, { message: 'Not Found' })
    }
    state.assetDownloads.push({ id: assetId, tag: upload.tag, bytes: stored.bytes })
    return {
      status: 200,
      ok: true,
      text: async () => '',
      json: async () => ({}),
      arrayBuffer: async () =>
        stored.buffer.buffer.slice(
          stored.buffer.byteOffset,
          stored.buffer.byteOffset + stored.buffer.byteLength
        )
    }
  }
}

export function fakeArtifacts({ tag, commit, bytes = 4096, signature = 'NotSigned', sourceTag }) {
  const parsed = parseReleaseTag(tag)
  if (!parsed) {
    throw new Error(`Invalid simulated tag ${tag}`)
  }
  const content = Buffer.from(`simulated-orca-windows-nsis:${sourceTag ?? tag}:${commit}`)
  const installer = Buffer.concat([
    content,
    Buffer.alloc(Math.max(0, bytes - content.length), 0xa5)
  ])
  const sha256 = createHash('sha256').update(installer).digest('hex')
  const evidence = {
    tag,
    commit,
    version: parsed.version,
    target: 'win32-x64-nsis',
    file: FORK_INSTALLER_NAME,
    bytes: installer.length,
    sha256,
    installerSignature: signature,
    installerSigner: '',
    appSignature: signature
  }
  return { installer, evidence, sha256 }
}

function writeArtifacts(directory, { installer, evidence }) {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, FORK_INSTALLER_NAME), installer)
  writeFileSync(join(directory, FORK_EVIDENCE_NAME), `${JSON.stringify(evidence, null, 2)}\n`)
}

/** One simulated a or b publication, exercising the same publisher logic CI uses. */
export async function simulatePublication({
  api,
  state,
  lane,
  baseVersion,
  commit,
  sourceTag,
  artifactDir = '.notes/sim/artifacts',
  bytes,
  signature
}) {
  const releases = await api.listReleases()
  const number = nextReleaseNumber({ lane, baseVersion, releases })
  const tag = formatReleaseTag(baseVersion, lane, number)
  const { installer, evidence, sha256 } = fakeArtifacts({
    tag,
    commit,
    bytes,
    signature,
    sourceTag
  })
  const directory = resolve(artifactDir, tag)
  writeArtifacts(directory, { installer, evidence })
  assertBuildEvidence({
    evidence,
    tag,
    version: evidence.version,
    commit,
    sha256,
    bytes: installer.length
  })
  if (lane === 'b') {
    assertPromotionSource({
      selected: {
        ...releases.find((release) => release.tag_name === sourceTag),
        tag_name: sourceTag
      },
      commit: await resolveTagCommit(api, sourceTag),
      baseVersion,
      prereleaseVerified: true
    })
  }
  const notes = buildReleaseNotes({
    version: evidence.version,
    commit,
    sha256,
    lane,
    sourceTag,
    runUrl: `https://github.com/${FORK_REPOSITORY}/actions/runs/${state.runId}`
  })
  await publish({
    api,
    lane,
    tag,
    version: evidence.version,
    baseVersion,
    commit,
    bytes: installer.length,
    digest: sha256,
    notes,
    sourceTag,
    installer: join(directory, FORK_INSTALLER_NAME)
  })
  const published = (await api.listReleases()).find((release) => release.tag_name === tag)
  const expectedLatest = shouldMarkLatest({ lane, baseVersion, tag, releases, sourceTag })
  if (published.draft !== false || published.prerelease !== (lane === 'a')) {
    throw new Error(`Simulated ${tag} has wrong draft/prerelease flags.`)
  }
  if ((published.make_latest === 'true') !== expectedLatest) {
    throw new Error(`Simulated ${tag} has wrong make_latest flag.`)
  }
  return { tag, version: evidence.version, sha256, bytes: installer.length, latest: expectedLatest }
}

export function summarizeState(state) {
  const tags = state.releases
    .map((release) => release.tag_name)
    .filter((tag) => parseReleaseTag(tag))
    .sort(compareReleaseTags)
  return {
    scenario: state.scenario,
    tags,
    latest: state.releases
      .filter((release) => release.make_latest === 'true')
      .map((release) => release.tag_name),
    prerelease: state.releases
      .filter((release) => release.prerelease)
      .map((release) => release.tag_name),
    drafts: state.releases.filter((release) => release.draft).map((release) => release.tag_name),
    tagCreates: state.tagCreates.length,
    releaseCreates: state.releaseCreates.length,
    uploads: state.uploads.length,
    errors: state.errors
  }
}

function usage() {
  throw new Error(
    'Usage: node simulate-fork-release.mjs <scenario> <base-version> <commit> <output-json> [a-tags] [b-sources]'
  )
}

async function main() {
  const [scenario, baseVersion, commit, output, aTags = '3', bSources = ''] = process.argv.slice(2)
  if (
    !scenario ||
    !/^\d+\.\d+\.\d+$/.test(baseVersion ?? '') ||
    !SHA_PATTERN.test(commit ?? '') ||
    !output
  ) {
    usage()
  }
  const { api, state } = createSimulatedApi({ scenario, runId: `sim-${scenario}` })
  const results = []
  const summary = { scenario, baseVersion, commit, publications: [], errors: [] }
  try {
    for (let i = 1; i <= Number(aTags); i += 1) {
      results.push(
        await simulatePublication({
          api,
          state,
          lane: 'a',
          baseVersion,
          commit,
          artifactDir: join(resolve(output, '..'), 'artifacts', scenario)
        })
      )
    }
    for (const sourceTag of bSources.split(',').filter(Boolean)) {
      results.push(
        await simulatePublication({
          api,
          state,
          lane: 'b',
          baseVersion,
          commit,
          sourceTag,
          artifactDir: join(resolve(output, '..'), 'artifacts', scenario)
        })
      )
    }
  } catch (error) {
    summary.errors.push(error.message)
  }
  summary.publications = results
  summary.state = summarizeState(state)
  mkdirSync(resolve(output, '..'), { recursive: true })
  writeFileSync(output, `${JSON.stringify(summary, null, 2)}\n`)
  console.log(JSON.stringify(summary, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

export { readFileSync, readdirSync, statSync }
