import { createHash, createSign, createVerify, generateKeyPairSync } from 'node:crypto'
import {
  buildStableManifestAssets,
  FORK_CHECKSUMS_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_SIGNATURE_NAME,
  parseStableManifest,
  verifyStableManifestAssets
} from '../../../../config/scripts/fork-release/fork-stable-manifest.mjs'

/** Offline test fixture: fixed simulated installer bytes, real release generator, no private sample files. */
export const FIXTURE_TAG = 'v1.4.313-b10'
export const FIXTURE_VERSION = '1.4.313-b10'
export const FIXTURE_CURRENT = '1.4.313-b9'
export const FIXTURE_COMMIT = 'a'.repeat(40)
export const FIXTURE_SOURCE_TAG = 'v1.4.313-a3'
export const FIXTURE_RELEASE_DATE = '2026-12-21T00:00:00.000Z'

/** Independent hardcoded oracles, verified against the generator output in the joint test. */
export const FIXTURE_EXE_SHA256 = '4e441a3533bb2c10cd5649981d395744213e09a336746b5a3458fee4057205ec'
export const FIXTURE_EXE_SHA512 =
  '36EcO8Z4/xAbiG/mJwXYTmx9e52+vqeS66VUPtkA/kBweaaWDOhbGUBWs9r8Z+BR/p8xluBVo0iolLT3OUUbSg=='
export const FIXTURE_MANIFEST_SHA256 =
  '61b1eba101acb99f665b3db4e2f9c60a845ebdbfa9358e89b3306838954a362a'
export const FIXTURE_SIGNATURE_PREFIX =
  '513f217aac5c61f7bd55317b0eaa1beabc196bad7da2770a060bc5d5b527428d'

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Deterministic non-executable 4096-byte simulated installer body. */
export function simulatedInstaller(): Buffer {
  const bytes = Buffer.alloc(4096)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = (index * 37 + 11) & 0xff
  }
  return bytes
}

export type FixtureSigner = { sign: (bytes: Uint8Array) => Buffer }

/** Test-only detached RSA signer; never used as production trust. */
export function createFixtureSigner(): {
  sign: (bytes: Uint8Array) => Buffer
  verify: (bytes: Uint8Array, signature: Uint8Array) => boolean
} {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    sign: (bytes) => createSign('RSA-SHA256').update(bytes).sign(privateKey),
    verify: (bytes, signature) =>
      createVerify('RSA-SHA256').update(bytes).verify(publicKey, signature)
  }
}

/** A deterministic 256-byte detached signature placeholder with a stable prefix. */
export function fixtureSignature(manifestBytes: Uint8Array): Buffer {
  const digest = createHash('sha256').update(manifestBytes).digest()
  const signature = Buffer.alloc(256)
  signature.set(Buffer.from(FIXTURE_SIGNATURE_PREFIX, 'hex'), 0)
  signature.set(digest, 32)
  return signature
}

export type ForkFixtureAssets = {
  assets: Record<string, Buffer>
  manifestBytes: Buffer
  signer: ReturnType<typeof createFixtureSigner>
  installer: Buffer
}

/** Generates every b asset in memory from reproducible bytes with the real release generator. */
export function createForkB10Fixture(options: { sign?: boolean } = {}): ForkFixtureAssets {
  const installer = simulatedInstaller()
  const signer = createFixtureSigner()
  const generated = buildStableManifestAssets({
    tag: FIXTURE_TAG,
    version: FIXTURE_VERSION,
    commit: FIXTURE_COMMIT,
    sourceTag: FIXTURE_SOURCE_TAG,
    installer,
    releaseDate: FIXTURE_RELEASE_DATE,
    ...(options.sign === false ? {} : { signer: (bytes: Uint8Array) => fixtureSignature(bytes) })
  })
  const assets: Record<string, Buffer> = {}
  for (const [name, bytes] of Object.entries(generated.assets)) {
    const content: unknown = bytes
    assets[name] =
      content instanceof Uint8Array ? Buffer.from(content) : Buffer.from(String(content))
  }
  return { assets, manifestBytes: Buffer.from(generated.manifestBytes), signer, installer }
}

export function fixtureAssetBytes(assets: Record<string, Uint8Array>, name: string): Uint8Array {
  const bytes = assets[name]
  if (!bytes) {
    throw new Error(`Missing generated fixture asset ${name}`)
  }
  return new Uint8Array(bytes)
}

export function fixtureMetadata() {
  const { assets } = createForkB10Fixture()
  return {
    tag: FIXTURE_TAG,
    version: FIXTURE_VERSION,
    sourceTag: FIXTURE_SOURCE_TAG,
    sourceCommit: FIXTURE_COMMIT,
    releaseDate: FIXTURE_RELEASE_DATE,
    digest: {
      bytes: 4096,
      sha256: FIXTURE_EXE_SHA256,
      sha512: FIXTURE_EXE_SHA512
    },
    assetSha256: Object.fromEntries(
      Object.entries(assets).map(([name, bytes]) => [name, sha256(bytes)])
    )
  }
}

export {
  buildStableManifestAssets,
  FORK_CHECKSUMS_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_SIGNATURE_NAME,
  parseStableManifest,
  verifyStableManifestAssets
}
