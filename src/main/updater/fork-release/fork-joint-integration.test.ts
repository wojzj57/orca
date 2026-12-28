import { describe, expect, it, vi } from 'vitest'
import {
  buildStableManifestAssets,
  createFixtureSignature,
  FORK_CHECKSUMS_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_SIGNATURE_NAME,
  parseStableManifest,
  verifyStableManifestAssets
} from '../../../../config/scripts/fork-release/fork-stable-manifest.mjs'
import { forkChecksumsLine, parseForkReleaseManifest } from './fork-release-manifest'
import {
  FIXTURE_EXE_SHA256,
  FIXTURE_EXE_SHA512,
  FIXTURE_MANIFEST_SHA256,
  sha256,
  simulatedInstaller
} from './fork-b10-test-fixture'
import { getForkReleaseConfig } from './fork-release-config'
import { ForkUpdateManager } from './fork-update-manager'
import type {
  ForkReleaseArtifacts,
  ForkReleaseCandidate,
  ForkUpdateSource
} from './fork-update-source'
import {
  getForkReleaseDownloadUrl,
  getForkReleaseUrl
} from '../../../shared/updater/fork-release-update-policy'

const { app, shell } = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '1.4.313-b9' },
  shell: { openExternal: vi.fn(async () => undefined) }
}))
vi.mock('electron', () => ({ app, shell }))

const TAG = 'v1.4.313-b10'
const VERSION = '1.4.313-b10'

/** Real release generator output, consumed by the real client parser and strategy. */
async function generatedAssets() {
  const installer = simulatedInstaller()
  const fixture = createFixtureSignature()
  const generated = buildStableManifestAssets({
    tag: TAG,
    version: VERSION,
    commit: 'a'.repeat(40),
    sourceTag: 'v1.4.313-a3',
    installer,
    releaseDate: '2026-12-21T00:00:00.000Z',
    signer: fixture.sign
  })
  return { assets: generatedAssetMap(generated), generated, fixture, installer }
}

const FIXTURE_EVIDENCE = {
  tag: TAG,
  version: VERSION,
  commit: 'a'.repeat(40),
  target: 'win32-x64-nsis',
  file: FORK_INSTALLER_NAME,
  bytes: 4096,
  sha256: FIXTURE_EXE_SHA256,
  installerSignature: 'NotSigned'
}

function generatedAssetMap(generated: {
  assets: Record<string, Uint8Array>
}): Record<string, Uint8Array> {
  const assets: Record<string, Uint8Array> = {}
  for (const [name, bytes] of Object.entries(generated.assets)) {
    assets[name] = new Uint8Array(bytes)
  }
  return assets
}

function candidate(signature = true): ForkReleaseCandidate {
  return {
    tag: TAG,
    version: VERSION,
    published: true,
    prerelease: false,
    draft: false,
    htmlUrl: getForkReleaseUrl(TAG),
    assets: [
      {
        name: FORK_INSTALLER_NAME,
        size: 4096,
        browserDownloadUrl: getForkReleaseDownloadUrl(TAG, FORK_INSTALLER_NAME)
      },
      {
        name: FORK_MANIFEST_NAME,
        size: 649,
        browserDownloadUrl: getForkReleaseDownloadUrl(TAG, FORK_MANIFEST_NAME)
      },
      {
        name: FORK_CHECKSUMS_NAME,
        size: 89,
        browserDownloadUrl: getForkReleaseDownloadUrl(TAG, FORK_CHECKSUMS_NAME)
      },
      ...(signature
        ? [
            {
              name: FORK_SIGNATURE_NAME,
              size: 256,
              browserDownloadUrl: getForkReleaseDownloadUrl(TAG, FORK_SIGNATURE_NAME)
            }
          ]
        : [])
    ]
  }
}

function sourceFor(
  assets: Record<string, Uint8Array>,
  candidates: ForkReleaseCandidate[],
  transportLog: string[]
): ForkUpdateSource {
  return {
    listReleases: async () => ({ candidates }),
    fetchReleaseArtifacts: async (selected): Promise<ForkReleaseArtifacts | null> => {
      const manifestBytes = assets[FORK_MANIFEST_NAME]
      if (!manifestBytes) {
        return null
      }
      transportLog.push(getForkReleaseDownloadUrl(TAG, FORK_MANIFEST_NAME))
      const parsed = parseForkReleaseManifest(manifestBytes)
      if (!parsed.ok || parsed.manifest.tag !== selected.tag) {
        return null
      }
      const sums = assets[FORK_CHECKSUMS_NAME]
      if (!sums || Buffer.from(sums).toString('utf8') !== forkChecksumsLine(parsed.manifest)) {
        return null
      }
      transportLog.push(getForkReleaseDownloadUrl(TAG, FORK_CHECKSUMS_NAME))
      const signature = assets[FORK_SIGNATURE_NAME] ?? null
      if (signature) {
        transportLog.push(getForkReleaseDownloadUrl(TAG, FORK_SIGNATURE_NAME))
      }
      return {
        candidate: selected,
        manifest: parsed.manifest,
        manifestBytes,
        signature,
        checksums: Buffer.from(sums).toString('utf8')
      }
    }
  }
}

async function managerFor(
  source: ForkUpdateSource,
  options: { trusted?: boolean; fixture?: ReturnType<typeof createFixtureSignature> } = {}
): Promise<ForkUpdateManager> {
  const manager = new ForkUpdateManager({
    config: getForkReleaseConfig(
      options.trusted === false || !options.fixture
        ? {}
        : {
            signatureConfigured: true,
            signatureVerifier: {
              verify: async (bytes, signature) => {
                try {
                  options.fixture!.verify(bytes, signature)
                  return true
                } catch {
                  return false
                }
              }
            }
          }
    ),
    source,
    getVersion: () => app.getVersion(),
    isForkBuild: () => true
  })
  await manager.resolveApplicability()
  manager.check(false)
  await vi.waitFor(() => manager.getStatus().state !== 'idle', { interval: 0 })
  for (let index = 0; index < 32; index += 1) {
    await Promise.resolve()
  }
  return manager
}

describe('release generator to client joint integration', () => {
  it('reproduces the exact generated b10 assets from fixed simulator installer bytes', async () => {
    const { assets, generated } = await generatedAssets()
    expect(generated.digest).toEqual({
      bytes: 4096,
      sha256: FIXTURE_EXE_SHA256,
      sha512: FIXTURE_EXE_SHA512
    })
    expect(sha256(generated.manifestBytes)).toBe(FIXTURE_MANIFEST_SHA256)
    expect(assets[FORK_SIGNATURE_NAME].length).toBe(256)
    const releaseSide = parseStableManifest(generated.manifestBytes.toString('utf8'))
    expect(releaseSide.manifest.version).toBe(VERSION)
    const clientSide = parseForkReleaseManifest(generated.manifestBytes)
    expect(clientSide.ok).toBe(true)
    if (!clientSide.ok) {
      return
    }
    expect(clientSide.manifest).toMatchObject({
      tag: TAG,
      installerSha256: FIXTURE_EXE_SHA256,
      installerSize: 4096,
      sourceTag: 'v1.4.313-a3',
      daemonProtocolVersion: 75
    })
  })

  it('unsigned three-asset release only prompts with the fixed b page', async () => {
    const { assets } = await generatedAssets()
    const publicAssets = { ...assets }
    delete publicAssets[FORK_SIGNATURE_NAME]
    const log: string[] = []
    const manager = await managerFor(sourceFor(publicAssets, [candidate(false)], log), {
      trusted: false
    })
    expect(manager.getStatus()).toMatchObject({
      state: 'error',
      messageCode: 'forkUnsignedOfficialRelease',
      forkReleaseUrl: getForkReleaseUrl(TAG)
    })
    expect(Object.keys(publicAssets).sort()).toEqual(
      [FORK_INSTALLER_NAME, FORK_MANIFEST_NAME, FORK_CHECKSUMS_NAME].sort()
    )
    expect(await manager.prepareDownload()).toBeNull()
    expect(log.every((url) => url.includes(`/releases/download/${TAG}/`))).toBe(true)
  })

  it('injected test trust offers the exact generated b release and keeps transport Fork-scoped', async () => {
    const { assets, fixture } = await generatedAssets()
    const log: string[] = []
    const manager = await managerFor(sourceFor(assets, [candidate()], log), { fixture })
    expect(manager.getStatus()).toMatchObject({ state: 'available', version: VERSION })
    const trusted = await manager.prepareDownload()
    expect(trusted?.manifest.installerSha256).toBe(FIXTURE_EXE_SHA256)
    expect(manager.getTrustedDownload()?.identity.tag).toBe(TAG)
    expect([...new Set(log)]).toEqual([
      getForkReleaseDownloadUrl(TAG, FORK_MANIFEST_NAME),
      getForkReleaseDownloadUrl(TAG, FORK_CHECKSUMS_NAME),
      getForkReleaseDownloadUrl(TAG, FORK_SIGNATURE_NAME)
    ])
    expect(log.some((url) => url.includes('stablyai'))).toBe(false)
  })

  it('rejects a missing signature, tampered manifest and wrong installer bytes', async () => {
    const { assets, generated, fixture } = await generatedAssets()
    const noSignature = { ...assets }
    delete noSignature[FORK_SIGNATURE_NAME]
    const missing = await managerFor(sourceFor(noSignature, [candidate()], []), { fixture })
    expect(missing.getStatus().state).not.toBe('available')

    const tampered = {
      ...assets,
      [FORK_MANIFEST_NAME]: new Uint8Array(
        Buffer.from(generated.manifestBytes.toString('utf8').replace(VERSION, '1.4.313-b11'))
      )
    }
    const wrongManifest = await managerFor(sourceFor(tampered, [candidate()], []), { fixture })
    expect(wrongManifest.getStatus().state).not.toBe('available')

    const wrongInstaller = {
      ...assets,
      [FORK_INSTALLER_NAME]: new Uint8Array(Buffer.from('not the generated installer'))
    }
    // Manifest still describes the generated 4096-byte installer; a wrong package must not verify.
    expect(() =>
      verifyStableManifestAssets({
        assets: wrongInstaller,
        tag: TAG,
        version: VERSION,
        commit: 'a'.repeat(40),
        sourceTag: 'v1.4.313-a3',
        evidence: FIXTURE_EVIDENCE,
        verifier: fixture.verify
      })
    ).toThrow()
  })
})
