import { describe, expect, it, vi } from 'vitest'

import { forkFeedOptions, getForkReleaseConfig } from './fork-release-config'
import { ForkUpdateManager } from './fork-update-manager'
import { forkArtifactIdentity } from './fork-update-policy'
import type { ForkReleaseArtifacts, ForkReleaseCandidate } from './fork-update-source'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import {
  FORK_INSTALLER_NAME,
  FORK_UPDATE_MANIFEST_NAME,
  getForkReleaseDownloadUrl,
  getForkReleaseUrl
} from '../../../shared/updater/fork-release-update-policy'
import {
  sha256FromInstaller,
  sha512FromInstaller,
  forkChecksumsLine,
  parseForkReleaseManifest
} from './fork-release-manifest'

const { app, shell } = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '1.4.313-b9', getPath: () => 'C:/tmp/orca-user-data' },
  shell: { openExternal: vi.fn(async () => undefined) }
}))
vi.mock('electron', () => ({ app, shell }))

const INSTALLER = new Uint8Array([3, 1, 4, 1, 5])
const SHA512 = sha512FromInstaller(INSTALLER)
const SHA256 = sha256FromInstaller(INSTALLER)
const SIGNATURE = new Uint8Array([9])

function candidate(tag: string): ForkReleaseCandidate {
  return {
    tag,
    version: tag.replace(/^v/, ''),
    published: true,
    prerelease: false,
    draft: false,
    htmlUrl: getForkReleaseUrl(tag),
    assets: [
      {
        name: FORK_INSTALLER_NAME,
        size: INSTALLER.length,
        browserDownloadUrl: getForkReleaseDownloadUrl(tag, FORK_INSTALLER_NAME)
      },
      {
        name: FORK_UPDATE_MANIFEST_NAME,
        size: 512,
        browserDownloadUrl: getForkReleaseDownloadUrl(tag, FORK_UPDATE_MANIFEST_NAME)
      }
    ]
  }
}

function manifestBytes(tag: string): Uint8Array {
  const version = tag.replace(/^v/, '')
  const text = [
    `version: ${version}`,
    `path: ${FORK_INSTALLER_NAME}`,
    `sha512: ${SHA512}`,
    'releaseDate: 2026-12-21T10:00:00.000Z',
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
    `    sourceTag: v${version.split('-')[0]}-a3`,
    `    sourceCommit: ${'a'.repeat(40)}`,
    `    installerSha256: ${SHA256}`
  ].join('\n')
  return new Uint8Array(Buffer.from(`${text}\n`, 'utf8'))
}

function makeArtifacts(tag: string): ForkReleaseArtifacts {
  const bytes = manifestBytes(tag)
  const parsed = parseForkReleaseManifest(bytes)
  if (!parsed.ok) {
    throw new Error('bad fixture')
  }
  return {
    candidate: candidate(tag),
    manifest: parsed.manifest,
    manifestBytes: bytes,
    signature: SIGNATURE,
    checksums: forkChecksumsLine(parsed.manifest)
  }
}

type Harness = {
  manager: ForkUpdateManager
  statuses: UpdateStatus[]
  artifacts: ForkReleaseArtifacts
  fetchArtifacts: ReturnType<typeof vi.fn>
  verifier: { verify: ReturnType<typeof vi.fn> }
}

function harness(
  options: { trusted?: boolean; tag?: string; candidates?: ForkReleaseCandidate[] } = {}
): Harness {
  const tag = options.tag ?? 'v1.4.313-b10'
  const artifacts = makeArtifacts(tag)
  const fetchArtifacts = vi.fn(async () => artifacts)
  const verifier = { verify: vi.fn(async () => true) }
  const candidates = options.candidates ?? [candidate(tag)]
  const statuses: UpdateStatus[] = []
  const manager = new ForkUpdateManager({
    config: getForkReleaseConfig(
      options.trusted === false ? {} : { signatureConfigured: true, signatureVerifier: verifier }
    ),
    source: {
      listReleases: async () => ({ candidates }),
      fetchReleaseArtifacts: fetchArtifacts
    },
    getVersion: () => app.getVersion(),
    isForkBuild: () => true,
    sendStatus: (status) => statuses.push(status)
  })
  return { manager, statuses, artifacts, fetchArtifacts, verifier }
}

async function settle(): Promise<void> {
  await vi.waitFor(() => undefined, { interval: 0 })
  for (let index = 0; index < 12; index += 1) {
    await Promise.resolve()
  }
}

describe('fork update manager', () => {
  it('offers b10 to a b9 client through the same strategy for menu and background checks', async () => {
    for (const userInitiated of [true, false]) {
      const { manager, statuses, fetchArtifacts } = harness()
      manager.check(userInitiated)
      await settle()
      expect(statuses[0]).toEqual({ state: 'checking', userInitiated: userInitiated || undefined })
      expect(statuses.at(-1)).toMatchObject({ state: 'available', version: '1.4.313-b10' })
      expect(fetchArtifacts).toHaveBeenCalled()
      const trusted = await manager.prepareDownload()
      expect(trusted?.manifest.tag).toBe('v1.4.313-b10')
    }
  })

  it('only prompts and opens the exact selected Fork b page when no production trust is configured', async () => {
    const { manager, statuses, fetchArtifacts } = harness({ trusted: false })
    manager.check(true)
    await settle()
    const status = statuses.at(-1)
    expect(status).toMatchObject({
      state: 'error',
      messageCode: 'forkUnsignedOfficialRelease',
      version: '1.4.313-b10',
      forkReleaseUrl: getForkReleaseUrl('v1.4.313-b10')
    })
    expect(fetchArtifacts).not.toHaveBeenCalled()
    expect(await manager.prepareDownload()).toBeNull()
    manager.openManualReleasePage()
    expect(shell.openExternal).toHaveBeenCalledWith(getForkReleaseUrl('v1.4.313-b10'))
  })

  it('discards the candidate when the detached signature fails before any download', async () => {
    const { manager, fetchArtifacts, verifier } = harness()
    manager.check(true)
    await settle()
    verifier.verify.mockResolvedValue(false)
    expect(await manager.prepareDownload()).toBeNull()
    expect(manager.getTrustedDownload()).toBeNull()
    expect(fetchArtifacts).toHaveBeenCalledTimes(2)
  })

  it('rejects a downgrade, a-series, draft, prerelease and older public releases', async () => {
    const cases: [ForkReleaseCandidate[], string][] = [
      [[candidate('v1.4.313-b9')], 'same'],
      [[candidate('v1.4.313-b8')], 'older'],
      [[candidate('v1.4.313-a10')], 'a-series'],
      [[{ ...candidate('v1.4.313-b11'), draft: true }], 'draft'],
      [[{ ...candidate('v1.4.313-b11'), prerelease: true }], 'prerelease']
    ]
    for (const [candidates, label] of cases) {
      const { manager, statuses, fetchArtifacts } = harness({ candidates })
      manager.check(true)
      await settle()
      expect(statuses.at(-1)?.state, label).toBe('not-available')
      expect(fetchArtifacts, label).not.toHaveBeenCalled()
      expect(await manager.prepareDownload(), label).toBeNull()
    }
  })

  it('binds source restoration, cancel/retry and restart to one verified candidate', async () => {
    const { manager, statuses, artifacts, verifier } = harness()
    manager.check(true)
    await settle()
    const trusted = await manager.prepareDownload()
    expect(trusted).not.toBeNull()
    const download = manager.getTrustedDownload()
    expect(download).not.toBeNull()
    const identity = forkArtifactIdentity(trusted!)
    expect(manager.isDownloadedPackageTrusted(identity)).toBe(true)
    expect(manager.isDownloadedPackageTrusted({ ...identity, tag: 'v1.4.313-b9' })).toBe(false)
    expect(
      manager.isDownloadedPackageTrusted({ ...identity, installerSha256: 'f'.repeat(64) })
    ).toBe(false)
    expect(manager.installerPathForTrustedDownload()).toContain('orca-fork-updater')

    manager.discardDownload()
    expect(manager.getTrustedDownload()).toBeNull()
    expect(manager.isDownloadedPackageTrusted(identity)).toBe(false)
    expect(await manager.prepareDownload()).toBeNull()

    manager.check(true)
    await settle()
    expect(statuses.at(-1)).toMatchObject({ state: 'available' })
    expect(await manager.prepareDownload()).not.toBeNull()
    expect(verifier.verify.mock.calls.at(-1)?.[0]).toEqual(artifacts.manifestBytes)
  })

  it('never assigns the manifest channel to the native updater or allows downgrade', () => {
    harness()
    expect(forkFeedOptions('v1.4.313-b10')).toEqual({
      provider: 'generic',
      url: 'https://github.com/wojzj57/orca/releases/download/v1.4.313-b10',
      channel: 'stable',
      useMultipleRangeRequest: false
    })
  })
})
