#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync, openAsBlob } from 'node:fs'
import { join, resolve } from 'node:path'

const repository = 'wojzj57/orca'
const installerName = 'orca-windows-setup.exe'
const evidenceName = 'windows-x64-build.json'
const shaPattern = /^[a-f0-9]{40}$/
const hashPattern = /^[a-f0-9]{64}$/

async function sha256(stream) {
  const hash = createHash('sha256')
  for await (const chunk of stream) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

async function verifyArtifact(directory, tag, version, commit) {
  const releaseTag = /^v(\d+\.\d+\.\d+)-block-([1-9]\d*)$/.exec(tag)
  const validationTag = /^fork-step1-v(\d+\.\d+\.\d+)\.([1-9]\d*)$/.exec(tag)
  const parsedTag = releaseTag ?? validationTag
  if (
    !parsedTag ||
    version !== `${parsedTag[1]}-block-${parsedTag[2]}` ||
    !shaPattern.test(commit)
  ) {
    throw new Error(
      'Expected a matching block version, release or validation tag, and full commit SHA.'
    )
  }
  const artifactDirectory = resolve(directory)
  const evidence = JSON.parse(readFileSync(join(artifactDirectory, evidenceName), 'utf8'))
  const installer = join(artifactDirectory, installerName)
  const bytes = statSync(installer).size
  if (
    evidence.tag !== tag ||
    evidence.version !== version ||
    evidence.commit !== commit ||
    evidence.target !== 'win32-x64-nsis' ||
    evidence.file !== installerName ||
    !Number.isSafeInteger(evidence.bytes) ||
    evidence.bytes <= 0 ||
    evidence.bytes !== bytes ||
    !hashPattern.test(evidence.sha256)
  ) {
    throw new Error('Windows x64 build evidence does not match the requested artifact and source.')
  }
  if ((await sha256(createReadStream(installer))) !== evidence.sha256) {
    throw new Error('Installer SHA-256 does not match Windows x64 build evidence.')
  }
  return { installer, evidence }
}

async function github(path, token, { method = 'GET', body, allowMissing = false } = {}) {
  const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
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
    throw new Error(
      `GitHub API ${method} ${path} failed (${response.status}): ${(await response.text()).slice(0, 300)}`
    )
  }
  return response.json()
}

async function tagCommit(tag, token) {
  const ref = await github(`/git/ref/tags/${encodeURIComponent(tag)}`, token, {
    allowMissing: true
  })
  if (!ref) {
    return null
  }
  if (ref.ref !== `refs/tags/${tag}` || !shaPattern.test(ref.object?.sha ?? '')) {
    throw new Error(`Unexpected remote tag object for ${tag}.`)
  }
  if (ref.object.type === 'commit') {
    return ref.object.sha
  }
  if (ref.object.type !== 'tag') {
    throw new Error(`Unsupported remote tag object for ${tag}.`)
  }
  const object = await github(`/git/tags/${ref.object.sha}`, token)
  if (
    object.sha !== ref.object.sha ||
    object.object?.type !== 'commit' ||
    !shaPattern.test(object.object.sha)
  ) {
    throw new Error(`Remote tag ${tag} must point directly to a commit.`)
  }
  return object.object.sha
}

async function releaseForTag(tag, token) {
  for (let page = 1; ; page += 1) {
    const releases = await github(`/releases?per_page=100&page=${page}`, token)
    if (!Array.isArray(releases)) {
      throw new Error('GitHub returned an invalid releases list.')
    }
    const match = releases.find((release) => release.tag_name === tag)
    if (match) {
      return match
    }
    if (releases.length < 100) {
      return null
    }
  }
}

function assertReleaseIdentity(release, tag, commit, evidence) {
  const bodyLines = typeof release.body === 'string' ? release.body.split(/\r?\n/) : []
  if (
    release.tag_name !== tag ||
    release.prerelease !== true ||
    release.name !== tag ||
    !bodyLines.includes(`Source commit: ${commit}`) ||
    !bodyLines.includes(`Installer SHA-256: ${evidence.sha256}`) ||
    !Number.isSafeInteger(release.id) ||
    !Array.isArray(release.assets) ||
    release.assets.some((asset) => asset.name !== installerName)
  ) {
    throw new Error(`Release ${tag} has mismatched provenance or unexpected assets.`)
  }
}

function assertDraft(release, tag, commit, evidence) {
  assertReleaseIdentity(release, tag, commit, evidence)
  if (release.draft !== true) {
    throw new Error(`Release ${tag} is already published.`)
  }
}

function assertAsset(release, evidence) {
  const assets = release.assets.filter((asset) => asset.name === installerName)
  if (assets.length !== 1) {
    throw new Error(`Expected exactly one ${installerName} asset.`)
  }
  const [asset] = assets
  if (
    !Number.isSafeInteger(asset.id) ||
    asset.state !== 'uploaded' ||
    asset.size !== evidence.bytes ||
    asset.digest !== `sha256:${evidence.sha256}`
  ) {
    throw new Error(`Release asset size, state, or SHA-256 digest differs from build evidence.`)
  }
  return asset
}

async function assertDownload(url, expectedHash, token) {
  const response = await fetch(
    url,
    token
      ? {
          headers: {
            Accept: 'application/octet-stream',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28'
          }
        }
      : {}
  )
  if (!response.ok || !response.body) {
    throw new Error(`Release asset download failed (${response.status}).`)
  }
  if ((await sha256(response.body)) !== expectedHash) {
    throw new Error('Downloaded release asset SHA-256 differs from build evidence.')
  }
}

async function verifyPublished(release, tag, version, commit, evidence) {
  assertReleaseIdentity(release, tag, commit, evidence)
  if (release.draft !== false) {
    throw new Error(`Release ${tag} is still a draft.`)
  }
  const asset = assertAsset(release, evidence)
  const publicUrl = new URL(asset.browser_download_url)
  if (
    publicUrl.origin !== 'https://github.com' ||
    publicUrl.pathname !== `/${repository}/releases/download/${tag}/${installerName}`
  ) {
    throw new Error('Release asset has an unexpected public download URL.')
  }
  await assertDownload(publicUrl, evidence.sha256)
  console.log(
    JSON.stringify({
      tag,
      commit,
      version,
      release: release.html_url,
      download: publicUrl.href,
      sha256: evidence.sha256
    })
  )
}

async function publish(tag, version, commit, installer, evidence) {
  if (!/^v\d+\.\d+\.\d+-block-[1-9]\d*$/.test(tag)) {
    throw new Error('Only positive-number v<base>-block-<number> tags can be published.')
  }
  const token = process.env.GH_TOKEN
  if (
    !token ||
    process.env.GITHUB_REPOSITORY !== repository ||
    process.env.GITHUB_SERVER_URL !== 'https://github.com' ||
    process.env.GITHUB_API_URL !== 'https://api.github.com' ||
    !/^\d+$/.test(process.env.GITHUB_RUN_ID ?? '')
  ) {
    throw new Error('Publishing requires the fork GitHub Actions context and GH_TOKEN.')
  }
  const existingTagCommit = await tagCommit(tag, token)
  if (existingTagCommit && existingTagCommit !== commit) {
    throw new Error(`Remote tag ${tag} points to another commit.`)
  }
  let release = await releaseForTag(tag, token)
  if (release) {
    if (!existingTagCommit) {
      throw new Error(`Release ${tag} has no remote tag.`)
    }
    if (release.draft === false) {
      await verifyPublished(release, tag, version, commit, evidence)
      return
    }
    assertDraft(release, tag, commit, evidence)
  }
  if (!existingTagCommit) {
    await github('/git/refs', token, {
      method: 'POST',
      body: { ref: `refs/tags/${tag}`, sha: commit }
    })
  }
  if ((await tagCommit(tag, token)) !== commit) {
    throw new Error(`Remote tag ${tag} changed.`)
  }
  if (!release) {
    release = await github('/releases', token, {
      method: 'POST',
      body: {
        tag_name: tag,
        target_commitish: commit,
        name: tag,
        body: [
          `Windows x64 NSIS prerelease for ${version}.`,
          `Source commit: ${commit}`,
          `CI run: https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`,
          `Installer SHA-256: ${evidence.sha256}`,
          `Installer signature: ${evidence.installerSignature ?? 'Unknown'}`
        ].join('\n\n'),
        draft: true,
        prerelease: true,
        generate_release_notes: false
      }
    })
  }
  assertDraft(release, tag, commit, evidence)
  if (release.assets.length === 0) {
    const upload = await fetch(
      `https://uploads.github.com/repos/${repository}/releases/${release.id}/assets?name=${encodeURIComponent(installerName)}`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        body: await openAsBlob(installer)
      }
    )
    if (!upload.ok) {
      throw new Error(
        `Release asset upload failed (${upload.status}): ${(await upload.text()).slice(0, 300)}`
      )
    }
  }
  release = await github(`/releases/${release.id}`, token)
  assertDraft(release, tag, commit, evidence)
  const asset = assertAsset(release, evidence)
  if ((await tagCommit(tag, token)) !== commit) {
    throw new Error(`Remote tag ${tag} changed.`)
  }
  await assertDownload(
    `https://api.github.com/repos/${repository}/releases/assets/${asset.id}`,
    evidence.sha256,
    token
  )
  release = await github(`/releases/${release.id}`, token, {
    method: 'PATCH',
    body: { draft: false, prerelease: true, make_latest: 'false' }
  })
  if ((await tagCommit(tag, token)) !== commit) {
    throw new Error(`Remote tag ${tag} changed after publication.`)
  }
  await verifyPublished(release, tag, version, commit, evidence)
}

try {
  const [command, directory, tag, version, commit, ...extra] = process.argv.slice(2)
  if (
    (command !== 'verify' && command !== 'publish') ||
    !directory ||
    !tag ||
    !version ||
    !commit ||
    extra.length
  ) {
    throw new Error(
      'Usage: node publish-fork-windows-x64.mjs <verify|publish> <artifact-dir> <tag> <version> <commit>'
    )
  }
  const { installer, evidence } = await verifyArtifact(directory, tag, version, commit)
  if (command === 'publish') {
    await publish(tag, version, commit, installer, evidence)
  } else {
    console.log(
      JSON.stringify({ tag, version, commit, bytes: evidence.bytes, sha256: evidence.sha256 })
    )
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
