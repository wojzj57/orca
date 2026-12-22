import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_B_TRUSTED_ASSETS,
  FORK_CHECKSUMS_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_SIGNATURE_NAME,
  buildStableManifestAssets,
  createFixtureSignature,
  digestInstaller,
  formatChecksums,
  parseStableManifest,
  readDaemonProtocolVersion,
  verifyStableManifestAssets
} from './fork-stable-manifest.mjs'

const COMMIT = 'a'.repeat(40)
const OTHER_COMMIT = 'b'.repeat(40)
const TAG = 'v1.4.313-b10'
const VERSION = '1.4.313-b10'
const SOURCE_TAG = 'v1.4.313-a3'
const RELEASE_DATE = '2026-12-21T00:00:00.000Z'
const INSTALLER = Buffer.from('b10-installer-fixture-bytes')

function fixture({
  signer,
  tag = TAG,
  version = VERSION,
  commit = COMMIT,
  sourceTag = SOURCE_TAG
} = {}) {
  return buildStableManifestAssets({
    tag,
    version,
    commit,
    sourceTag,
    installer: INSTALLER,
    releaseDate: RELEASE_DATE,
    ...(signer ? { signer } : {})
  })
}

function check(assets, overrides = {}) {
  return verifyStableManifestAssets({
    assets,
    tag: TAG,
    version: VERSION,
    commit: COMMIT,
    sourceTag: SOURCE_TAG,
    ...overrides
  })
}

describe('internal manifest v1 generation', () => {
  it('derives every digest from the final installer bytes and keeps the electron-updater shape', () => {
    const { assets, digest } = fixture()
    expect(Object.keys(assets).sort()).toEqual(FORK_B_PUBLIC_ASSETS.slice().sort())
    expect(digest).toEqual(digestInstaller(INSTALLER))
    const text = assets[FORK_MANIFEST_NAME].toString('utf8')
    const { manifest, file, fork } = parseStableManifest(text)
    expect(manifest.version).toBe(VERSION)
    expect(manifest.path).toBe(FORK_INSTALLER_NAME)
    expect(file.url).toBe(FORK_INSTALLER_NAME)
    expect(file.size).toBe(INSTALLER.length)
    expect(file.sha512).toBe(digest.sha512)
    expect(manifest.sha512).toBe(digest.sha512)
    expect(createHash('sha512').update(INSTALLER).digest('base64')).toBe(digest.sha512)
    expect(manifest.releaseDate).toBe(RELEASE_DATE)
    expect(manifest.vendor.daemonProtocolVersion).toBe(readDaemonProtocolVersion())
    expect(fork).toEqual({
      schemaVersion: 1,
      product: 'com.wojzj57.orca',
      channel: 'stable',
      target: 'win32-x64',
      sourceTag: SOURCE_TAG,
      sourceCommit: COMMIT,
      installerSha256: digest.sha256
    })
    expect(assets[FORK_CHECKSUMS_NAME].toString('utf8')).toBe(
      formatChecksums(FORK_INSTALLER_NAME, digest.sha256)
    )
    expect(assets[FORK_CHECKSUMS_NAME].toString('utf8')).toBe(
      `${digest.sha256}  ${FORK_INSTALLER_NAME}\n`
    )
    expect(text).not.toMatch(/https?:|github\.com|fullVersion|channel: a/)
    expect(assets[FORK_SIGNATURE_NAME]).toBeUndefined()
  })
  it('rejects an a source on another base, a lane mismatch or a bad releaseDate', () => {
    expect(() => fixture({ sourceTag: 'v1.4.314-a1' })).toThrow(/a source/)
    expect(() => fixture({ sourceTag: 'v1.4.313-b9' })).toThrow(/a source/)
    expect(() => fixture({ tag: 'v1.4.313-a11', version: '1.4.313-a11' })).toThrow(/b tag/)
    expect(() => fixture({ version: '1.4.313-b11' })).toThrow(/b tag/)
    expect(() => fixture({ commit: OTHER_COMMIT.slice(0, 39) })).toThrow(/commit/)
    expect(() =>
      buildStableManifestAssets({
        tag: TAG,
        version: VERSION,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        installer: INSTALLER,
        releaseDate: '2026-12-21T00:00:00Z'
      })
    ).toThrow(/releaseDate/)
  })
})

describe('internal manifest v1 verification', () => {
  it('accepts the generated set and binds it to tag, version, a source and commit', () => {
    const result = check(fixture().assets)
    expect(result.sha256).toBe(createHash('sha256').update(INSTALLER).digest('hex'))
    expect(result.signaturesVerified).toBe(false)
    expect(() => check(fixture().assets, { tag: 'v1.4.313-b9' })).toThrow(/b tag/)
    expect(() => check(fixture().assets, { version: '1.4.313-b11' })).toThrow(/b tag/)
    expect(() => check(fixture().assets, { commit: OTHER_COMMIT })).toThrow(/commit|source/i)
    expect(() => check(fixture().assets, { sourceTag: 'v1.4.313-a2' })).toThrow(/source|commit/i)
    expect(() => check(fixture().assets, { sourceTag: 'v1.4.314-a1' })).toThrow(/a source/)
  })
  it('rejects a missing asset, an extra asset and a tampered installer', () => {
    const { assets } = fixture()
    for (const name of FORK_B_PUBLIC_ASSETS) {
      const incomplete = { ...assets }
      delete incomplete[name]
      expect(() => check(incomplete)).toThrow(/unexpected or missing files/)
    }
    expect(() => check({ ...assets, 'extra.txt': Buffer.from('x') })).toThrow(
      /unexpected or missing files/
    )
    const tampered = { ...assets, [FORK_INSTALLER_NAME]: Buffer.from('other-installer-bytes') }
    expect(() => check(tampered)).toThrow(/sha512|checksum|installer/i)
    const flipped = Buffer.from(INSTALLER)
    flipped[0] ^= 0xff
    expect(() => check({ ...assets, [FORK_INSTALLER_NAME]: flipped })).toThrow(/sha512/)
  })
  it('rejects a manifest rewritten with a different binding or digest', () => {
    const { assets } = fixture()
    const text = assets[FORK_MANIFEST_NAME].toString('utf8')
    for (const replacement of [
      ['sourceTag: v1.4.313-a3', 'sourceTag: v1.4.313-a2'],
      ['sourceCommit: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', `sourceCommit: ${OTHER_COMMIT}`],
      ['version: 1.4.313-b10', 'version: 1.4.313-b11'],
      ['channel: stable', 'channel: beta'],
      ['target: win32-x64', 'target: win32-arm64'],
      ['schemaVersion: 1', 'schemaVersion: 2'],
      ['path: orca-windows-setup.exe', 'path: https://evil.example/setup.exe']
    ]) {
      const altered = { ...assets, [FORK_MANIFEST_NAME]: Buffer.from(text.replace(...replacement)) }
      expect(() => check(altered)).toThrow()
    }
    expect(() =>
      check({
        ...assets,
        [FORK_CHECKSUMS_NAME]: Buffer.from(`${'c'.repeat(64)}  ${FORK_INSTALLER_NAME}\n`)
      })
    ).toThrow(/SHA256SUMS/)
  })
  it('rejects a manifest whose sha512 does not match the final installer bytes', () => {
    const { assets } = fixture()
    const text = assets[FORK_MANIFEST_NAME].toString('utf8')
    const wrong = createHash('sha512').update('other-bytes').digest('base64')
    const altered = {
      ...assets,
      [FORK_MANIFEST_NAME]: Buffer.from(
        text.replaceAll(
          assets[FORK_MANIFEST_NAME].toString('utf8').match(/sha512: (\S+)/)[1],
          wrong
        )
      )
    }
    expect(() => check(altered)).toThrow(/sha512/)
  })
  it('verifies evidence against the final installer bytes', () => {
    const { assets, digest } = fixture()
    const evidence = {
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      target: 'win32-x64-nsis',
      file: FORK_INSTALLER_NAME,
      bytes: digest.bytes,
      sha256: digest.sha256,
      installerSignature: 'NotSigned'
    }
    expect(check(assets, { evidence }).sha256).toBe(digest.sha256)
    expect(() => check(assets, { evidence: { ...evidence, sha256: 'c'.repeat(64) } })).toThrow(
      /does not match/
    )
  })
})

describe('trusted test-only signature path', () => {
  it('verifies the exact original manifest bytes only through an injected verifier', () => {
    const keys = createFixtureSignature()
    const { assets, manifestBytes } = fixture({ signer: keys.sign })
    expect(Object.keys(assets).sort()).toEqual(FORK_B_TRUSTED_ASSETS.slice().sort())
    const verify = (bytes, signature) => {
      expect(bytes.equals(manifestBytes)).toBe(true)
      keys.verify(bytes, signature)
    }
    expect(check(assets, { verifier: verify }).signaturesVerified).toBe(true)
    expect(() => check(assets)).toThrow(/unexpected or missing files/)
    const rewritten = Buffer.from(
      manifestBytes.toString('utf8').replace('schemaVersion: 1', 'schemaVersion: 2')
    )
    expect(() =>
      check({ ...assets, [FORK_MANIFEST_NAME]: rewritten }, { verifier: verify })
    ).toThrow()
    expect(() =>
      check(
        { ...assets, [FORK_SIGNATURE_NAME]: Buffer.from('not-a-signature') },
        { verifier: verify }
      )
    ).toThrow(/signature/)
    const badCommit = Buffer.from(manifestBytes.toString('utf8').replace(COMMIT, OTHER_COMMIT))
    expect(() =>
      check({ ...assets, [FORK_MANIFEST_NAME]: badCommit }, { verifier: verify })
    ).toThrow()
  })
})
