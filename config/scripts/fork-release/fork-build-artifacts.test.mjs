import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { build } from './build-fork-windows-x64.mjs'
import {
  assertBuilderOutput,
  assertBuildArtifactTree,
  collectBuilderChannelManifests,
  collectUploadNames,
  isTrustedManifestName,
  writeBuildManifestAssets
} from './fork-build-artifacts.mjs'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_EVIDENCE_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME
} from './fork-release-policy.mjs'
import { verifyStableManifestAssets } from './fork-stable-manifest.mjs'
import { verifyForkArtifact } from './verify-fork-artifact.mjs'
import { collectPackagedIdentityProblems } from './fork-identity-contract.mjs'

const COMMIT = 'a'.repeat(40)
const BASE = '1.4.313'
const SOURCE_TAG = 'v1.4.313-a3'
const TAG = 'v1.4.313-b10'
const VERSION = '1.4.313-b10'
const RELEASE_DATE = '2026-12-21T00:00:00.000Z'
const INSTALLER = Buffer.from('packaged-b10-installer-fixture')
const IDENTITY = Buffer.from('{\n  "schemaVersion": 1,\n  "product": "com.wojzj57.orca"\n}\n')

function workflowEnv(tag, sourceTag) {
  return {
    ORCA_FORK_RELEASE: '1',
    ORCA_BACKGROUND_LAUNCH: '1',
    PACKAGE_TAG: tag,
    EXPECTED_COMMIT: COMMIT,
    ...(sourceTag ? { SOURCE_TAG: sourceTag } : {})
  }
}

/** Only the external build processes are replaced; the real packageInstaller post-builder logic runs. */
function packagingStub(dist, { lane, stray = [] } = {}) {
  return async ({ version }) => {
    mkdirSync(join(dist, 'resources'), { recursive: true })
    writeFileSync(join(dist, FORK_INSTALLER_NAME), INSTALLER)
    const channelYml = lane === 'a' ? 'a4.yml' : 'b10.yml'
    writeFileSync(join(dist, channelYml), 'version: 1.4.313-b10\nfiles: []\n')
    for (const name of stray) {
      if (name !== FORK_MANIFEST_NAME) {
        writeFileSync(join(dist, name), 'version: 1.4.313-b10\nfiles: []\n')
      }
    }
    if (lane === 'a') {
      // The a lane has no generated manifest; an accidental one must fail the gate.
      if (stray.includes(FORK_MANIFEST_NAME)) {
        writeFileSync(join(dist, FORK_MANIFEST_NAME), 'version: 1.4.313-a4\n')
      }
    }
    return {
      dist,
      packagedVersion: version,
      lane
    }
  }
}

function buildOptions(tag, sourceTag, dist, { stray = [] } = {}) {
  return {
    workflowEnv: workflowEnv(tag, sourceTag),
    packaging: packagingStub(dist, { lane: tag.includes('-a') ? 'a' : 'b', stray }),
    checkoutCommit: () => COMMIT,
    packageVersion: () => ({ version: BASE }),
    signatureReader: () => [{ status: 'NotSigned', signerSubject: '' }, { status: 'NotSigned' }],
    runtime: { platform: 'win32', arch: 'x64' }
  }
}

function fixtureDist() {
  return mkdtempSync(join(tmpdir(), 'orca-build-artifacts-test-'))
}

describe('packaging post-builder handoff', () => {
  it('treats b1.yml as a normal builder byproduct that is never a public or trusted asset', () => {
    expect(
      collectBuilderChannelManifests(['b1.yml', 'a3.yml', 'latest.yml', 'SHA256SUMS'])
    ).toEqual(['a3.yml', 'b1.yml'])
    expect(isTrustedManifestName('b1.yml')).toBe(false)
    expect(isTrustedManifestName(FORK_MANIFEST_NAME)).toBe(true)
    expect(collectUploadNames('b')).toEqual([...FORK_B_PUBLIC_ASSETS, FORK_EVIDENCE_NAME])
    expect(collectUploadNames('a')).toEqual([FORK_INSTALLER_NAME, FORK_EVIDENCE_NAME])
    expect(collectUploadNames('b')).not.toContain('b10.yml')
    expect(
      assertBuildArtifactTree([...FORK_B_PUBLIC_ASSETS, 'b1.yml', 'windows-x64-build.json'], {
        lane: 'b'
      })
    ).toContain('b1.yml')
  })
  it('writes the v1 manifest only from final installer bytes and verifies the read-back', () => {
    const dist = fixtureDist()
    writeFileSync(join(dist, FORK_INSTALLER_NAME), INSTALLER)
    const written = writeBuildManifestAssets({
      dist,
      lane: 'b',
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      releaseDate: RELEASE_DATE,
      write: writeFileSync
    })
    expect(written.sort()).toEqual([FORK_MANIFEST_NAME, 'SHA256SUMS'].sort())
    const assets = Object.fromEntries(
      FORK_B_PUBLIC_ASSETS.map((name) => [name, readFileSync(join(dist, name))])
    )
    const verified = verifyStableManifestAssets({
      assets,
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG
    })
    expect(verified.sha256).toBe(createHash('sha256').update(INSTALLER).digest('hex'))
    const manifest = parse(assets[FORK_MANIFEST_NAME].toString('utf8'))
    expect(manifest.vendor.fork.sourceTag).toBe(SOURCE_TAG)
    expect(manifest.releaseDate).toBe(RELEASE_DATE)
    expect(assets.SHA256SUMS.toString('utf8')).toBe(`${verified.sha256}  ${FORK_INSTALLER_NAME}\n`)
  })
  it('runs the real build() post-builder logic for a b tag with only external processes stubbed', async () => {
    const dist = fixtureDist()
    await build(TAG, COMMIT, buildOptions(TAG, SOURCE_TAG, dist))
    const files = readdirSync(dist)
    expect(files).toContain('b10.yml')
    expect(files).toContain(FORK_MANIFEST_NAME)
    expect(files).toContain('SHA256SUMS')
    expect(files).toContain(FORK_EVIDENCE_NAME)
    const verified = await verifyForkArtifact(dist, TAG, VERSION, COMMIT, SOURCE_TAG)
    expect(verified.bytes).toBe(INSTALLER.length)
    expect(assertBuildArtifactTree(files, { lane: 'b' })).toContain(FORK_MANIFEST_NAME)
    const manifest = parse(readFileSync(join(dist, FORK_MANIFEST_NAME), 'utf8'))
    expect(manifest.vendor.fork.installerSha256).toBe(verified.sha256)
    expect(readFileSync(join(dist, 'b10.yml'), 'utf8')).toBe('version: 1.4.313-b10\nfiles: []\n')
    expect(collectUploadNames('b')).not.toContain('b1.yml')
  })
  it('keeps an a build a single manual installer with no update manifest', async () => {
    const dist = fixtureDist()
    const aTag = 'v1.4.313-a4'
    await build(aTag, COMMIT, buildOptions(aTag, undefined, dist))
    const files = readdirSync(dist)
    expect(files).toContain(FORK_INSTALLER_NAME)
    expect(files).toContain(FORK_EVIDENCE_NAME)
    expect(files).toContain('a4.yml')
    expect(files).not.toContain(FORK_MANIFEST_NAME)
    expect(files).not.toContain('SHA256SUMS')
    expect(collectUploadNames('a')).toEqual([FORK_INSTALLER_NAME, FORK_EVIDENCE_NAME])
  })
  it('rejects an a build whose dist already contains latest.yml', async () => {
    const dist = fixtureDist()
    await expect(
      build(
        'v1.4.313-a4',
        COMMIT,
        buildOptions('v1.4.313-a4', undefined, dist, { stray: [FORK_MANIFEST_NAME] })
      )
    ).rejects.toThrow(/must not ship a public update manifest/)
  })
  it('checks the packaged identity file inside resources but never uploads it', () => {
    const dist = fixtureDist()
    mkdirSync(join(dist, 'resources'))
    writeFileSync(join(dist, 'resources', 'orca-fork-identity.json'), IDENTITY)
    expect(
      collectPackagedIdentityProblems({ resourcesDir: join(dist, 'resources'), expected: true })
    ).toEqual([])
    expect(collectUploadNames('b')).not.toContain('orca-fork-identity.json')
    expect(collectUploadNames('a')).not.toContain('orca-fork-identity.json')
    expect(
      assertBuilderOutput([FORK_INSTALLER_NAME, 'b1.yml', 'resources'], { lane: 'b' })
    ).toContain('b1.yml')
  })
})
