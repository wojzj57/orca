import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createRequire } from 'node:module'
import { getAppCacheDir } from 'electron-updater/out/AppAdapter'
import {
  createForkB10Fixture,
  FIXTURE_EXE_SHA256,
  FIXTURE_MANIFEST_SHA256,
  fixtureAssetBytes,
  fixtureMetadata,
  sha256
} from './fork-b10-test-fixture'
import {
  FORK_INSTALLER_NAME,
  FORK_UPDATE_CHECKSUMS_NAME,
  FORK_UPDATE_MANIFEST_NAME,
  FORK_UPDATE_MANIFEST_SIGNATURE_NAME,
  FORK_UPDATER_CACHE_DIR_NAME,
  getForkReleaseDownloadUrl,
  getForkReleaseUrl
} from '../../../shared/updater/fork-release-update-policy'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { getForkReleaseConfig, forkFeedOptions } from './fork-release-config'
import { parseForkReleaseManifest } from './fork-release-manifest'
import { forkInstallerPath, verifyCachedForkInstaller } from './fork-update-cache'
import { runVerifiedForkUpdateDownload, acceptsForkUpdateTarget } from './fork-update-download'
import { ForkUpdateManager } from './fork-update-manager'
import { forkArtifactIdentity } from './fork-update-policy'
import type {
  ForkReleaseArtifacts,
  ForkReleaseCandidate,
  ForkUpdateSource
} from './fork-update-source'
import type { ForkDownloadHooks } from './fork-update-download'

const require = createRequire(import.meta.url)
const { NsisUpdater } = require('electron-updater/out/NsisUpdater.js')

const TAG = 'v1.4.313-b10'
const VERSION = '1.4.313-b10'
const CURRENT = '1.4.313-b9'

const { app } = vi.hoisted(() => ({ app: { isPackaged: true, getVersion: () => CURRENT } }))
vi.mock('electron', () => ({
  app,
  net: { fetch: vi.fn(), request: vi.fn() },
  session: { fromPartition: vi.fn() },
  shell: { openExternal: vi.fn() }
}))

let fixtureAssets: Record<string, Uint8Array>

beforeEach(() => {
  fixtureAssets = createForkB10Fixture().assets
})

function sampleBytes(name: string): Promise<Uint8Array> {
  return Promise.resolve(fixtureAssetBytes(fixtureAssets, name))
}

/** Offline transport: only the exact tag-scoped Fork asset URLs resolve, from the copied sample bytes. */
function simulatedTransport(files: Map<string, Uint8Array>) {
  return {
    fetch: vi.fn(async (url: string) => {
      const bytes = files.get(url)
      return bytes
        ? new Response(Buffer.from(bytes), { status: 200 })
        : new Response(null, { status: 404 })
    }),
    request: vi.fn()
  }
}

function candidate(overrides: Partial<ForkReleaseCandidate> = {}): ForkReleaseCandidate {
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
        name: FORK_UPDATE_MANIFEST_NAME,
        size: 649,
        browserDownloadUrl: getForkReleaseDownloadUrl(TAG, FORK_UPDATE_MANIFEST_NAME)
      },
      {
        name: FORK_UPDATE_CHECKSUMS_NAME,
        size: 89,
        browserDownloadUrl: getForkReleaseDownloadUrl(TAG, FORK_UPDATE_CHECKSUMS_NAME)
      },
      {
        name: FORK_UPDATE_MANIFEST_SIGNATURE_NAME,
        size: 256,
        browserDownloadUrl: getForkReleaseDownloadUrl(TAG, FORK_UPDATE_MANIFEST_SIGNATURE_NAME)
      }
    ],
    ...overrides
  }
}

/** Matches electron-updater's getDefaultChannelName() for the current platform. */
function nativeChannelFileName(): string {
  const prefix =
    process.platform === 'linux'
      ? `-linux${process.arch === 'x64' ? '' : `-${process.arch}`}`
      : process.platform === 'darwin'
        ? '-mac'
        : ''
  return `latest${prefix}.yml`
}

function sampleSource(
  transport: ReturnType<typeof simulatedTransport>,
  overrides: {
    manifest?: Uint8Array
    omitSignature?: boolean
    candidates?: ForkReleaseCandidate[]
  } = {}
): ForkUpdateSource & { assets: Map<string, Uint8Array>; ready: Promise<void> } {
  const manifest = overrides.manifest
  const files = new Map<string, Uint8Array>()
  const byName = new Map<string, Uint8Array>()
  const put = async (name: string, bytes?: Uint8Array): Promise<void> => {
    const content = bytes ?? fixtureAssetBytes(fixtureAssets, name)
    byName.set(name, content)
    files.set(getForkReleaseDownloadUrl(TAG, name), content)
  }
  const ready = (async () => {
    await put(FORK_UPDATE_MANIFEST_NAME, manifest)
    files.set(
      getForkReleaseDownloadUrl(TAG, nativeChannelFileName()),
      byName.get(FORK_UPDATE_MANIFEST_NAME)!
    )
    // The stable channel makes electron-updater request stable.yml on Windows.
    files.set(getForkReleaseDownloadUrl(TAG, 'stable.yml'), byName.get(FORK_UPDATE_MANIFEST_NAME)!)
    await put(FORK_UPDATE_CHECKSUMS_NAME)
    if (!overrides.omitSignature) {
      await put(FORK_UPDATE_MANIFEST_SIGNATURE_NAME)
    }
  })()
  transport.fetch.mockImplementation(async (url: string) => {
    await ready
    const bytes = files.get(url)
    return bytes
      ? new Response(Buffer.from(bytes), { status: 200 })
      : new Response(null, { status: 404 })
  })
  const source: ForkUpdateSource & { assets: Map<string, Uint8Array>; ready: Promise<void> } = {
    assets: files,
    ready,
    listReleases: async () => ({ candidates: overrides.candidates ?? [candidate()] }),
    fetchReleaseArtifacts: async (selected): Promise<ForkReleaseArtifacts | null> => {
      await ready
      const bytes = byName.get(FORK_UPDATE_MANIFEST_NAME)
      if (!bytes) {
        return null
      }
      const parsed = parseForkReleaseManifest(bytes)
      if (!parsed.ok || parsed.manifest.tag !== selected.tag) {
        return null
      }
      const sums = byName.get(FORK_UPDATE_CHECKSUMS_NAME)
      if (
        !sums ||
        Buffer.from(sums).toString('utf8') !==
          `${parsed.manifest.installerSha256}  ${FORK_INSTALLER_NAME}\n`
      ) {
        return null
      }
      const signature = byName.get(FORK_UPDATE_MANIFEST_SIGNATURE_NAME) ?? null
      return {
        candidate: selected,
        manifest: parsed.manifest,
        manifestBytes: bytes,
        signature,
        checksums: Buffer.from(sums).toString('utf8')
      }
    }
  }
  return source
}

/** Test-only verifier: detached signature must equal sha256 of the verified manifest's original bytes. */
const offlineVerifier = {
  verify: async (manifestBytes: Uint8Array, signature: Uint8Array): Promise<boolean> =>
    signature.length === 256 &&
    sha256(manifestBytes) === FIXTURE_MANIFEST_SHA256 &&
    Buffer.from(signature)
      .toString('hex')
      .startsWith('513f217aac5c61f7bd55317b0eaa1beabc196bad7da2770a060bc5d5b527428d')
}

/** Real ElectronHttpExecutor with only createRequest replaced by an offline stream. */
class SimulatedExecutor extends ElectronHttpExecutor {
  constructor(
    private readonly bytes: Uint8Array,
    private readonly assets: Map<string, Uint8Array>
  ) {
    super(undefined)
  }

  createRequest(requestOptions: unknown, callback: (response: unknown) => void) {
    const options: { hostname?: string; path?: string } =
      typeof requestOptions === 'object' && requestOptions !== null ? requestOptions : {}
    const url = `https://${options.hostname ?? ''}${options.path ?? ''}`
    const payload = this.assets.get(url.split('?')[0]) ?? this.bytes
    const body = Buffer.from(payload)
    const request = Object.assign(new EventEmitter(), {
      end: () => {
        const response = Object.assign(Readable.from([body], { objectMode: false }), {
          statusCode: 200,
          statusMessage: 'OK',
          headers: { 'content-length': String(body.length) },
          setEncoding: () => {}
        })
        callback(response)
      },
      abort: () => {}
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the simulated request implements only end/abort/on, which the native executor calls.
    return request as never
  }
}

function makeHooks(status: UpdateStatus): { hooks: ForkDownloadHooks; statuses: UpdateStatus[] } {
  const statuses: UpdateStatus[] = []
  return {
    statuses,
    hooks: {
      getStatus: () => status,
      sendStatus: (next) => statuses.push(next),
      setAvailableVersion: vi.fn(),
      isDownloadInFlight: () => false,
      setDownloadInFlight: vi.fn()
    }
  }
}

/** The real 6.8.12 NsisUpdater, with only its HTTP transport replaced by an offline stream. */
async function realUpdater(
  installerBytes: Uint8Array,
  sandbox: string,
  assets: Map<string, Uint8Array>
): Promise<InstanceType<typeof NsisUpdater>> {
  const updater = new NsisUpdater(null, {
    version: CURRENT,
    name: 'Orca',
    isPackaged: true,
    appUpdateConfigPath: join(sandbox, 'app-update.yml'),
    userDataPath: sandbox,
    baseCachePath: getAppCacheDir(),
    whenReady: async () => {},
    relaunch: () => {},
    quit: () => {},
    onQuit: () => {}
  })
  await writeFile(
    join(sandbox, 'app-update.yml'),
    `provider: generic\nurl: https://127.0.0.1/fork-updates-disabled/\nupdaterCacheDirName: ${FORK_UPDATER_CACHE_DIR_NAME}\n`
  )
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.allowDowngrade = false
  // Only the request reaches the simulated transport; native checksum, cache and install wiring stay real.
  updater.httpExecutor = new SimulatedExecutor(installerBytes, assets)
  updater.verifySignature = async () => null
  return updater
}

async function checkedManager(
  source: ForkUpdateSource & { ready?: Promise<void> },
  options: { trusted?: boolean } = {}
): Promise<ForkUpdateManager> {
  const manager = new ForkUpdateManager({
    config: getForkReleaseConfig(
      options.trusted === false
        ? {}
        : { signatureConfigured: true, signatureVerifier: offlineVerifier }
    ),
    source,
    getVersion: () => CURRENT,
    isForkBuild: () => true
  })
  await manager.resolveApplicability()
  await source.ready
  manager.check(false)
  await vi.waitFor(() => manager.getStatus().state !== 'idle', { interval: 0 })
  for (let index = 0; index < 32; index += 1) {
    await Promise.resolve()
  }
  await vi.waitFor(
    () => manager.getStatus().state === 'available' || manager.getStatus().state === 'error',
    {
      interval: 0,
      timeout: 2000
    }
  )
  return manager
}

describe('generated b10 fixture cross-validation', () => {
  it('matches the published metadata, manifest v1 bindings and checksums', async () => {
    const metadata = fixtureMetadata()
    expect(metadata.tag).toBe(TAG)
    expect(metadata.sourceTag).toBe('v1.4.313-a3')
    expect(metadata.digest.bytes).toBe(4096)
    expect(metadata.digest.sha256).toBe(FIXTURE_EXE_SHA256)
    for (const [name, expected] of Object.entries(metadata.assetSha256)) {
      expect(sha256(await sampleBytes(name)), name).toBe(expected)
    }
    const manifestBytes = await sampleBytes(FORK_UPDATE_MANIFEST_NAME)
    expect(sha256(manifestBytes)).toBe(FIXTURE_MANIFEST_SHA256)
    const parsed = parseForkReleaseManifest(manifestBytes)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }
    expect(parsed.manifest).toMatchObject({
      version: VERSION,
      tag: TAG,
      installerName: FORK_INSTALLER_NAME,
      installerSha256: FIXTURE_EXE_SHA256,
      installerSize: 4096,
      sourceTag: 'v1.4.313-a3',
      daemonProtocolVersion: 75
    })
    expect(parsed.manifest.installerSha512).toBe(metadata.digest.sha512)
    expect(Buffer.from(await sampleBytes(FORK_UPDATE_CHECKSUMS_NAME)).toString('utf8')).toBe(
      `${FIXTURE_EXE_SHA256}  ${FORK_INSTALLER_NAME}\n`
    )
    expect(
      await offlineVerifier.verify(
        manifestBytes,
        await sampleBytes(FORK_UPDATE_MANIFEST_SIGNATURE_NAME)
      )
    ).toBe(true)
  })
})

describe('Fork trusted path with the real electron-updater 6.8.12', () => {
  let sandbox: string
  const originalLocalAppData = process.env.LOCALAPPDATA
  const originalXdgCacheHome = process.env.XDG_CACHE_HOME

  beforeEach(async () => {
    sandbox = await mkdtemp(join(tmpdir(), 'orca-fork-b10-'))
    // getAppCacheDir() reads LOCALAPPDATA on win32 and XDG_CACHE_HOME elsewhere.
    process.env.LOCALAPPDATA = sandbox
    process.env.XDG_CACHE_HOME = sandbox
    await rm(join(getAppCacheDir(), FORK_UPDATER_CACHE_DIR_NAME, 'pending'), {
      recursive: true,
      force: true
    })
    await mkdir(join(getAppCacheDir(), FORK_UPDATER_CACHE_DIR_NAME, 'pending'), { recursive: true })
  })

  afterEach(async () => {
    if (originalLocalAppData === undefined) {
      delete process.env.LOCALAPPDATA
    } else {
      process.env.LOCALAPPDATA = originalLocalAppData
    }
    if (originalXdgCacheHome === undefined) {
      delete process.env.XDG_CACHE_HOME
    } else {
      process.env.XDG_CACHE_HOME = originalXdgCacheHome
    }
    await rm(join(getAppCacheDir(), FORK_UPDATER_CACHE_DIR_NAME, 'pending'), {
      recursive: true,
      force: true
    })
    await rm(sandbox, { recursive: true, force: true })
  })

  it('goes from the real check entrance through the correct file to a confirmable installed state', async () => {
    const installerBytes = await sampleBytes(FORK_INSTALLER_NAME)
    const transport = simulatedTransport(new Map())
    const source = sampleSource(transport)
    const manager = await checkedManager(source)
    await source.ready
    const officialPending = join(getAppCacheDir(), 'orca-updater', 'pending', FORK_INSTALLER_NAME)
    await mkdir(join(getAppCacheDir(), 'orca-updater', 'pending'), { recursive: true })
    await writeFile(officialPending, Buffer.from('official leftover'))
    const status: UpdateStatus = { state: 'available', version: VERSION, changelog: null }
    const { hooks: downloadHooks, statuses } = makeHooks(status)
    const updater = await realUpdater(installerBytes, sandbox, source.assets)
    expect(acceptsForkUpdateTarget(CURRENT, VERSION)).toBe(true)

    await runVerifiedForkUpdateDownload(manager, updater, downloadHooks)

    expect(updater.allowDowngrade).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(app.getVersion()).toBe(CURRENT)
    expect(updater.currentVersion.format()).toBe(CURRENT)
    expect(statuses.at(-1)).toEqual({ state: 'downloaded', version: VERSION })
    const nativePath = forkInstallerPath()
    expect(nativePath).toBe(
      join(getAppCacheDir(), FORK_UPDATER_CACHE_DIR_NAME, 'pending', FORK_INSTALLER_NAME)
    )
    expect(manager.installerPathForTrustedDownload()).toBe(nativePath)
    expect(updater.installerPath).toBe(nativePath)
    const cached = await readFile(nativePath)
    expect(cached.length).toBe(installerBytes.length)
    expect(cached.equals(Buffer.from(installerBytes))).toBe(true)
    expect(await verifyCachedForkInstaller(manager.getTrustedDownload()!.identity)).toBe(true)
    expect(manager.getTrustedDownload()!.candidate.manifest.installerSha256).toBe(
      FIXTURE_EXE_SHA256
    )
    expect(await readFile(officialPending, 'utf8')).toBe('official leftover')
    await rm(officialPending, { force: true })
  })

  it('rejects b10→b9, a-series and older public versions without native work', async () => {
    const cases: [string, boolean][] = [
      ['1.4.313-b10', false],
      ['1.4.313-a9', false],
      ['1.4.313-b9', true],
      ['1.4.312-b20', true]
    ]
    for (const [current, expected] of cases) {
      expect(acceptsForkUpdateTarget(current, VERSION), current).toBe(expected)
    }
    const transport = simulatedTransport(new Map())
    const source = sampleSource(transport)
    const manager = await checkedManager(source)
    const updater = await realUpdater(
      await sampleBytes(FORK_INSTALLER_NAME),
      sandbox,
      source.assets
    )
    const { hooks: downloadHooks, statuses } = makeHooks({
      state: 'available',
      version: VERSION,
      changelog: null
    })
    manager.currentVersion = () => '1.4.313-b11'
    await runVerifiedForkUpdateDownload(manager, updater, downloadHooks)
    expect(statuses.at(-1)).toBeUndefined()
    expect(updater.installerPath).toBeNull()
    expect(manager.getTrustedDownload()).toBeNull()
  })

  it('unsigned production config only prompts with the fixed b10 release page', async () => {
    const transport = simulatedTransport(new Map())
    const source = sampleSource(transport, { omitSignature: true })
    const manager = await checkedManager(source, { trusted: false })
    expect(manager.getStatus()).toMatchObject({
      state: 'error',
      messageCode: 'forkUnsignedOfficialRelease',
      forkReleaseUrl: getForkReleaseUrl(TAG)
    })
    const updater = await realUpdater(
      await sampleBytes(FORK_INSTALLER_NAME),
      sandbox,
      source.assets
    )
    const { hooks: downloadHooks, statuses } = makeHooks({ state: 'error', message: 'x' })
    await runVerifiedForkUpdateDownload(manager, updater, downloadHooks)
    expect(statuses).toEqual([])
    expect(updater.installerPath).toBeNull()
  })

  it('rejects a missing detached signature under injected test trust', async () => {
    const transport = simulatedTransport(new Map())
    const source = sampleSource(transport, { omitSignature: true })
    const manager = await checkedManager(source)
    expect(manager.getStatus().state).not.toBe('available')
    expect(await manager.prepareDownload()).toBeNull()
  })

  it('rejects a tampered manifest and never downloads', async () => {
    const original = await sampleBytes(FORK_UPDATE_MANIFEST_NAME)
    const tampered = new Uint8Array(
      Buffer.from(Buffer.from(original).toString('utf8').replace(VERSION, '1.4.313-b11'))
    )
    const transport = simulatedTransport(new Map())
    const source = sampleSource(transport, { manifest: tampered })
    const manager = await checkedManager(source)
    expect(manager.getStatus().state).not.toBe('available')
    const updater = await realUpdater(
      await sampleBytes(FORK_INSTALLER_NAME),
      sandbox,
      source.assets
    )
    const { hooks: downloadHooks, statuses } = makeHooks({ state: 'error', message: 'x' })
    await runVerifiedForkUpdateDownload(manager, updater, downloadHooks)
    expect(statuses).toEqual([])
    expect(updater.installerPath).toBeNull()
  })

  it('rejects an install object mismatch and never confirms the update', async () => {
    const installerBytes = await sampleBytes(FORK_INSTALLER_NAME)
    const transport = simulatedTransport(new Map())
    const source = sampleSource(transport)
    const manager = await checkedManager(source)
    await manager.prepareDownload()
    const identity = manager.getTrustedDownload()?.identity ?? null
    if (!identity) {
      throw new Error('verified candidate was not prepared')
    }
    // A native download that returns a different file must not become an installable object.
    const status: UpdateStatus = { state: 'available', version: VERSION, changelog: null }
    const { hooks: downloadHooks, statuses } = makeHooks(status)
    const updater = await realUpdater(installerBytes, sandbox, source.assets)
    updater.downloadUpdate = async () => [join(sandbox, 'wrong-installer.exe')]
    await runVerifiedForkUpdateDownload(manager, updater, downloadHooks)
    expect(statuses).not.toContainEqual({ state: 'downloaded', version: VERSION })
    expect(manager.getTrustedDownload()).toBeNull()
    expect(updater.installerPath).toBeNull()
    expect(manager.isDownloadedPackageTrusted(identity)).toBe(false)
  })

  it('rejects a cached package whose digest does not match this verified identity', async () => {
    const parsed = parseForkReleaseManifest(await sampleBytes(FORK_UPDATE_MANIFEST_NAME))
    if (!parsed.ok) {
      throw new Error('bad sample manifest')
    }
    const identity = forkArtifactIdentity({
      candidate: candidate(),
      manifest: parsed.manifest,
      manifestBytes: await sampleBytes(FORK_UPDATE_MANIFEST_NAME),
      signature: await sampleBytes(FORK_UPDATE_MANIFEST_SIGNATURE_NAME),
      checksums: '',
      feedUrl: forkFeedOptions(TAG).url
    })
    await writeFile(forkInstallerPath(), Buffer.from([1, 2, 3]))
    expect(await verifyCachedForkInstaller(identity)).toBe(false)
    expect(await verifyCachedForkInstaller({ ...identity, installerSize: 3 })).toBe(false)
  })
})
