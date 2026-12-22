import { describe, expect, it, vi } from 'vitest'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import {
  FORK_INSTALLER_NAME,
  FORK_UPDATE_CHECKSUMS_NAME,
  FORK_UPDATE_MANIFEST_NAME,
  FORK_UPDATE_MANIFEST_SIGNATURE_NAME,
  getForkReleaseDownloadUrl
} from '../../../shared/updater/fork-release-update-policy'
import { getForkReleaseConfig } from './fork-release-config'
import {
  forkChecksumsLine,
  parseForkReleaseManifest,
  sha256FromInstaller,
  sha512FromInstaller
} from './fork-release-manifest'
import {
  matchesForkArtifactIdentity,
  resolveForkUpdateDecision,
  selectForkUpdateCandidate,
  verifyForkUpdateArtifacts,
  forkArtifactIdentity,
  type ForkTrustedCandidate
} from './fork-update-policy'
import type {
  ForkReleaseArtifacts,
  ForkReleaseCandidate,
  ForkUpdateSource
} from './fork-update-source'

const INSTALLER = new Uint8Array([1, 2, 3, 4, 5])
const SHA512 = sha512FromInstaller(INSTALLER)
const SHA256 = sha256FromInstaller(INSTALLER)
const COMMIT = 'a'.repeat(40)

function release(tag: string, overrides: Partial<ForkReleaseCandidate> = {}): ForkReleaseCandidate {
  const version = tag.replace(/^v/, '')
  return {
    tag,
    version,
    published: true,
    prerelease: false,
    draft: false,
    htmlUrl: `https://github.com/wojzj57/orca/releases/tag/${tag}`,
    assets: [
      {
        name: FORK_UPDATE_MANIFEST_NAME,
        size: 512,
        browserDownloadUrl: getForkReleaseDownloadUrl(tag, FORK_UPDATE_MANIFEST_NAME)
      },
      {
        name: FORK_UPDATE_CHECKSUMS_NAME,
        size: 80,
        browserDownloadUrl: getForkReleaseDownloadUrl(tag, FORK_UPDATE_CHECKSUMS_NAME)
      },
      {
        name: FORK_UPDATE_MANIFEST_SIGNATURE_NAME,
        size: 64,
        browserDownloadUrl: getForkReleaseDownloadUrl(tag, FORK_UPDATE_MANIFEST_SIGNATURE_NAME)
      },
      {
        name: FORK_INSTALLER_NAME,
        size: INSTALLER.length,
        browserDownloadUrl: getForkReleaseDownloadUrl(tag, FORK_INSTALLER_NAME)
      }
    ],
    ...overrides
  }
}

function manifestBytes(tag: string, replacements: Record<string, string> = {}): Uint8Array {
  const version = tag.replace(/^v/, '')
  const base = version.split('-')[0]
  const lines = [
    `version: ${version}`,
    `path: ${FORK_INSTALLER_NAME}`,
    `sha512: ${SHA512}`,
    `releaseDate: 2026-12-21T10:00:00.000Z`,
    'files:',
    `  - url: ${FORK_INSTALLER_NAME}`,
    `    sha512: ${SHA512}`,
    `    size: ${INSTALLER.length}`,
    'vendor:',
    `  daemonProtocolVersion: ${PROTOCOL_VERSION}`,
    '  fork:',
    '    schemaVersion: 1',
    '    product: com.wojzj57.orca',
    '    channel: stable',
    '    target: win32-x64',
    `    sourceTag: v${base}-a3`,
    `    sourceCommit: ${COMMIT}`,
    `    installerSha256: ${SHA256}`
  ]
  const text = Object.entries(replacements).reduce(
    (all, [key, value]) => all.replace(new RegExp(`^(\\s*)${key}:.*$`, 'm'), `$1${key}: ${value}`),
    lines.join('\n')
  )
  return new Uint8Array(Buffer.from(`${text}\n`, 'utf8'))
}

function artifacts(tag: string, signature: Uint8Array | null = new Uint8Array([9])) {
  const candidate = release(tag)
  const bytes = manifestBytes(tag)
  const parsed = parseForkReleaseManifest(bytes)
  if (!parsed.ok) {
    throw new Error('bad fixture')
  }
  return {
    candidate,
    manifest: parsed.manifest,
    manifestBytes: bytes,
    signature,
    checksums: forkChecksumsLine(parsed.manifest)
  } satisfies ForkReleaseArtifacts
}

function source(
  candidates: ForkReleaseCandidate[],
  store = new Map<string, ForkReleaseArtifacts>()
): ForkUpdateSource {
  for (const candidate of candidates) {
    if (candidate.tag.startsWith('v')) {
      store.set(candidate.tag, artifacts(candidate.tag))
    }
  }
  return {
    listReleases: async () => ({ candidates }),
    fetchReleaseArtifacts: async (candidate) => store.get(candidate.tag) ?? null
  }
}

const verifier = {
  verify: async (bytes: Uint8Array, sig: Uint8Array) => sig[0] === 9 && bytes.length > 0
}
const trustedConfig = () =>
  getForkReleaseConfig({ signatureConfigured: true, signatureVerifier: verifier })
const unsignedConfig = () => getForkReleaseConfig()

describe('fork release candidate ordering', () => {
  it('offers b10 to b9 and never the reverse, a-series, draft, prerelease or older public version', () => {
    const candidates = [
      release('v1.4.313-b10'),
      release('v1.4.313-b9'),
      release('v1.4.313-b11'),
      release('v1.4.312-b20'),
      release('v1.4.313-a10'),
      release('v1.4.314-b1'),
      release('v1.4.313-b12', { draft: true }),
      release('v1.4.313-b13', { prerelease: true })
    ]
    expect(selectForkUpdateCandidate(candidates, '1.4.313-b9')?.tag).toBe('v1.4.314-b1')
    expect(selectForkUpdateCandidate([release('v1.4.313-b10')], '1.4.313-b9')?.tag).toBe(
      'v1.4.313-b10'
    )
    expect(selectForkUpdateCandidate([release('v1.4.313-b9')], '1.4.313-b10')).toBeNull()
    expect(selectForkUpdateCandidate([release('v1.4.313-a10')], '1.4.313-b9')).toBeNull()
    expect(selectForkUpdateCandidate([release('v1.4.313-b10')], '1.4.313-a9')).toBeNull()
    expect(selectForkUpdateCandidate([release('v1.4.313-b10')], '1.4.313')).toBeNull()
  })
})

describe('fork manifest v1', () => {
  it('accepts the exact v1 shape and binds source tag, digest and protocol', () => {
    const parsed = parseForkReleaseManifest(manifestBytes('v1.4.313-b10'))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }
    expect(parsed.manifest.tag).toBe('v1.4.313-b10')
    expect(parsed.manifest.installerSha512).toBe(SHA512)
    expect(parsed.manifest.installerSha256).toBe(SHA256)
    expect(parsed.manifest.daemonProtocolVersion).toBe(PROTOCOL_VERSION)
    expect(parsed.manifest.sourceTag).toBe('v1.4.313-a3')
  })

  it('rejects wrong product, channel, target, schema, checksums and protocol', () => {
    const cases: [string, string, string][] = [
      ['product', 'com.stablyai.orca', 'binding'],
      ['channel', 'rc', 'binding'],
      ['target', 'win32-arm64', 'binding'],
      ['schemaVersion', '2', 'binding'],
      ['installerSha256', 'B'.repeat(64), 'binding'],
      ['daemonProtocolVersion', String(PROTOCOL_VERSION - 1), 'protocol'],
      ['sha512', sha512FromInstaller(new Uint8Array([9])), 'checksums'],
      ['version', '1.4.313-a10', 'version']
    ]
    for (const [key, value, reason] of cases) {
      const parsed = parseForkReleaseManifest(manifestBytes('v1.4.313-b10', { [key]: value }))
      expect(parsed.ok, `${key}: ${value}`).toBe(false)
      if (!parsed.ok) {
        expect(parsed.reason, `${key}: ${value}`).toBe(reason)
      }
    }
  })
})

describe('fork update trust and replaceable source', () => {
  it('is manual-only without local signature config; never downloads', async () => {
    const fetchArtifacts = vi.fn(async () => artifacts('v1.4.313-b10'))
    const decision = await resolveForkUpdateDecision(
      [release('v1.4.313-b10')],
      '1.4.313-b9',
      unsignedConfig(),
      fetchArtifacts
    )
    expect(decision).toMatchObject({ kind: 'manual', reason: 'unsigned' })
    expect(fetchArtifacts).not.toHaveBeenCalled()
  })

  it('offers only verified original manifest bytes with matching bindings', async () => {
    const fixture = artifacts('v1.4.313-b10')
    const decision = await resolveForkUpdateDecision(
      [release('v1.4.313-b10')],
      '1.4.313-b9',
      trustedConfig(),
      async () => fixture
    )
    expect(decision.kind).toBe('offer')
    expect(await verifyForkUpdateArtifacts(fixture, trustedConfig())).toEqual({
      ok: true,
      manifest: fixture.manifest
    })
    expect(
      await verifyForkUpdateArtifacts(
        { ...fixture, signature: new Uint8Array([8]) },
        trustedConfig()
      )
    ).toEqual({ ok: false, reason: 'signature-invalid' })
    expect(
      await verifyForkUpdateArtifacts({ ...fixture, checksums: 'wrong\n' }, trustedConfig())
    ).toEqual({ ok: false, reason: 'binding-mismatch' })
    expect(
      await verifyForkUpdateArtifacts(
        { ...fixture, candidate: release('v1.4.313-b11') },
        trustedConfig()
      )
    ).toMatchObject({ ok: false })
  })

  it('a replaceable HTTP source drives the same decision without touching the upstream feed', async () => {
    const candidates = [release('v1.4.313-b10')]
    const github = source(candidates)
    const alternative = source(candidates)
    const decisions = await Promise.all(
      [github, alternative].map((replaceable) =>
        resolveForkUpdateDecision(candidates, '1.4.313-b9', trustedConfig(), (candidate) =>
          replaceable.fetchReleaseArtifacts(candidate)
        )
      )
    )
    expect(decisions.map((decision) => decision.kind)).toEqual(['offer', 'offer'])
    expect(decisions[0]).toMatchObject({ candidate: { tag: 'v1.4.313-b10' } })
  })

  it('binds the cache identity to tag, feed, verified manifest and artifact digest', () => {
    const fixture = artifacts('v1.4.313-b10')
    const candidate: ForkTrustedCandidate = {
      candidate: fixture.candidate,
      manifest: fixture.manifest,
      manifestBytes: fixture.manifestBytes,
      signature: fixture.signature!,
      checksums: fixture.checksums,
      feedUrl: fixture.manifest.feedUrl
    }
    const identity = forkArtifactIdentity(candidate)
    expect(matchesForkArtifactIdentity(identity, candidate)).toBe(true)
    expect(matchesForkArtifactIdentity({ ...identity, tag: 'v1.4.313-b9' }, candidate)).toBe(false)
    expect(
      matchesForkArtifactIdentity(
        { ...identity, installerSha512: sha512FromInstaller(new Uint8Array([7])) },
        candidate
      )
    ).toBe(false)
    expect(matchesForkArtifactIdentity({ ...identity, protocol: 1 }, candidate)).toBe(false)
  })
})
