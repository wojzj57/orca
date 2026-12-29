import { parse } from 'yaml'
import { compareAppVersions } from '../../../src/shared/app-lifecycle/identity/app-version.ts'
import {
  compareForkBVersions,
  isForkBVersion
} from '../../../src/shared/updater/fork-release-update-policy.ts'
import {
  readManifestDaemonProtocolVersion,
  isDaemonProtocolDowngrade
} from '../../../src/shared/updater/daemon-protocol-downgrade.ts'
import { PROTOCOL_VERSION } from '../../../src/main/daemon/protocol/daemon-protocol-version.ts'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, mkdir, link, lstat, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  collectOfficialBaselineIdentityProblems,
  expectedDisplayName,
  expectedRepository,
  FORK_INSTALLER_NAME,
  OFFICIAL_AUTHENTICODE_PUBLISHER,
  OFFICIAL_PUBLISHER_NAME,
  packageProduct,
  sha256Of,
  verifyOfflinePackage
} from './offline-package.mjs'
import {
  matchesOfficialPair,
  evidenceDigest,
  readEvidence,
  writeNewEvidence
} from './recovery-evidence.mjs'

const refuse = (reason) => ({ ok: false, reason })
const kinds = ['officialBaseline', 'verifiedFork']
function compatible(protocol, version) {
  if (!Number.isSafeInteger(protocol) || protocol <= 0) {
    return false
  }
  // The offline pair must allow both replacing the source and switching back to it.
  return (
    !isDaemonProtocolDowngrade({
      runningVersion: version,
      targetVersion: version,
      runningProtocol: protocol,
      targetProtocol: PROTOCOL_VERSION
    }) &&
    !isDaemonProtocolDowngrade({
      runningVersion: version,
      targetVersion: version,
      runningProtocol: PROTOCOL_VERSION,
      targetProtocol: protocol
    })
  )
}

export async function acquireOfflinePackage({ source, manifest, destDir, kind }) {
  if (!source || !manifest || !destDir || !kinds.includes(kind)) {
    return refuse('Missing local package input.')
  }
  const bytes = await readFile(source).catch(() => null)
  if (!bytes || bytes.length !== manifest.bytes || sha256Of(bytes) !== manifest.sha256) {
    return refuse('Source digest mismatch.')
  }
  await mkdir(destDir, { recursive: true })
  const file = join(destDir, `${kind}.exe`)
  const stage = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(stage, bytes, { flag: 'wx', mode: 0o600, flush: true })
    await link(stage, file)
  } catch (error) {
    if (error.code !== 'EEXIST' || sha256Of(await readFile(file)) !== manifest.sha256) {
      return refuse('Offline package collision.')
    }
  } finally {
    await rm(stage, { force: true })
  }
  return { ok: true, path: file, sha256: manifest.sha256, bytes: bytes.length }
}

export function packageStore({ root, readSignature, readMetadata }) {
  const dir = join(root, 'packages')
  const index = join(dir, 'inventory.json')
  const fileFor = (pkg) => join(dir, pkg.sha256, `${pkg.kind}.exe`)
  const save = (packages, installed) =>
    writeNewEvidence(index, { version: 1, packages, installed }, { overwrite: true })

  async function verifyInstalled({ installDir, version, kind, legacy = false }) {
    const resources = join(installDir, 'resources')
    const binary = join(installDir, 'Orca.exe')
    const marker = readEvidence(join(resources, 'orca-fork-identity.json'))
    const metadata = readEvidence(join(resources, 'app.asar.unpacked', 'out', 'package.json'))
    const feed = parse(await readFile(join(resources, 'app-update.yml'), 'utf8'))
    const signature = await readSignature(binary)
    const pe = await readMetadata(binary)
    const product = legacy ? 'Orca' : expectedDisplayName(kind)
    if (
      metadata?.version !== version ||
      pe.productName !== product ||
      (legacy &&
        (metadata.name !== 'orca-compiled-output' || !/^[a-f0-9]{40}$/.test(metadata.commit)))
    ) {
      return refuse('Installed product or version is wrong.')
    }
    if (kind === 'officialBaseline') {
      if (
        marker !== null ||
        feed?.provider !== 'github' ||
        feed.owner !== 'stablyai' ||
        feed.repo !== 'orca' ||
        !signature.ok ||
        signature.publisher !== OFFICIAL_AUTHENTICODE_PUBLISHER
      ) {
        return refuse('Official identity, publisher or update source changed.')
      }
    } else if (
      marker?.schemaVersion !== 1 ||
      marker.product !== packageProduct(kind) ||
      Object.keys(marker).length !== 2 ||
      feed?.provider !== 'generic' ||
      feed.url !== 'https://127.0.0.1/fork-updates-disabled/' ||
      signature.status !== 'NotSigned'
    ) {
      return refuse('Orcab identity or update source changed.')
    }
    return { ok: true }
  }

  async function verify(pkg, file, version) {
    if (
      !kinds.includes(pkg?.kind) ||
      !/^[a-f0-9]{64}$/.test(pkg.sha256) ||
      pkg.arch !== 'win32-x64' ||
      !compatible(pkg.manifestDaemonProtocolVersion, pkg.version) ||
      pkg.tag !== `v${pkg.version}` ||
      pkg.source !==
        `https://github.com/${expectedRepository(pkg.kind)}/releases/download/${pkg.tag}/${
          FORK_INSTALLER_NAME
        }`
    ) {
      return refuse('Unpinned installer identity.')
    }
    const bytes = await readFile(file).catch(() => null)
    if (!bytes) {
      return refuse('Missing offline installer.')
    }
    const official = pkg.kind === 'officialBaseline'
    const signature = await readSignature(file)
    const pe = await readMetadata(file)
    const checked = verifyOfflinePackage({
      pkg,
      bytes,
      expected: { version, displayName: expectedDisplayName(pkg.kind) },
      signature: official ? signature : undefined,
      verifier: (_bytes, sig) => sig.ok && sig.publisher === OFFICIAL_AUTHENTICODE_PUBLISHER
    })
    if (!checked.ok) {
      return refuse(checked.problems.join(' '))
    }
    if (official) {
      const problems = collectOfficialBaselineIdentityProblems({
        pkg,
        installedVersion: version ?? pkg.installedVersion
      })
      if (
        problems.length ||
        (pkg.point?.facts?.profileIds?.length && !matchesOfficialPair(root, pkg)) ||
        pe.companyName !== pkg.peCompanyName ||
        pe.productName !== pkg.peProductName ||
        pe.fileVersion !== pkg.version ||
        pe.productVersion !== pkg.version ||
        pkg.manifestSize !== bytes.length ||
        pkg.manifestSha512 !== createHash('sha512').update(bytes).digest('base64') ||
        !Number.isSafeInteger(pkg.manifestDaemonProtocolVersion)
      ) {
        return refuse(`Official release evidence mismatch. ${problems.join(' ')}`)
      }
    } else if (
      signature.status !== 'NotSigned' ||
      !/^\d+\.\d+\.\d+-b[1-9]\d*$/.test(pkg.version) ||
      pe.productVersion !== pkg.version ||
      pe.productName !== 'Orcab' ||
      pkg.protocol !== 'sentinel-v1'
    ) {
      return refuse('Retained installer is not the recorded unsigned Orcab b build.')
    }
    return { ok: true, pkg: { ...pkg, verified: true } }
  }

  async function captureCurrent(installer, version) {
    const bytes = await readFile(installer)
    if (!isForkBVersion(version)) {
      const pe = await readMetadata(installer)
      const signature = await readSignature(installer)
      if (
        !/^\d+\.\d+\.\d+-a[1-9]\d*$/.test(version) ||
        signature.status !== 'NotSigned' ||
        pe.productVersion !== version ||
        pe.productName !== 'Orcab'
      ) {
        return refuse('Invalid manual installer.')
      }
      return { ok: true, current: { kind: 'manual', version, sha256: sha256Of(bytes) } }
    }
    const kind = 'verifiedFork'
    const repository = expectedRepository(kind)
    const pkg = {
      kind,
      version,
      tag: `v${version}`,
      product: packageProduct(kind),
      arch: 'win32-x64',
      repository,
      origin: 'https://github.com',
      installerName: FORK_INSTALLER_NAME,
      source: `https://github.com/${repository}/releases/download/v${version}/${
        FORK_INSTALLER_NAME
      }`,
      signature: 'unsigned',
      protocol: 'sentinel-v1',
      manifestDaemonProtocolVersion: PROTOCOL_VERSION,
      bytes: bytes.length,
      sha256: sha256Of(bytes),
      capturedAt: new Date().toISOString()
    }
    const checked = await verify(pkg, installer, version)
    if (!checked.ok) {
      return checked
    }
    const copied = await acquireOfflinePackage({
      source: installer,
      manifest: pkg,
      destDir: dirname(fileFor(pkg)),
      kind
    })
    if (!copied.ok) {
      return copied
    }
    return { ok: true, current: checked.pkg }
  }

  async function readOriginal(sourceDir, version) {
    const directory = join(sourceDir, 'official')
    const release = readEvidence(join(directory, 'release.json'))
    if (!release) {
      return null
    }
    const original = join(directory, FORK_INSTALLER_NAME)
    const metadata = parse(await readFile(join(directory, 'latest.yml'), 'utf8'))
    const asset = release.assets?.find((item) => item.name === FORK_INSTALLER_NAME)
    const listed = metadata?.files?.find((item) => item.url === FORK_INSTALLER_NAME)
    if (
      !asset ||
      !listed ||
      Object.hasOwn(metadata, 'daemonProtocolVersion') ||
      !compatible(readManifestDaemonProtocolVersion(metadata), version) ||
      [metadata.arch, metadata.vendor?.arch, asset.arch, listed.arch].some(
        (arch) => arch !== undefined && !['x64', 'win32-x64'].includes(arch)
      ) ||
      metadata.vendor?.fork !== undefined ||
      asset.size !== listed.size ||
      release.draft !== false ||
      release.prerelease !== false ||
      release.tag_name !== `v${version}` ||
      metadata.version !== version ||
      metadata.path !== FORK_INSTALLER_NAME ||
      metadata.sha512 !== listed.sha512 ||
      !/^sha256:[\da-f]{64}$/.test(asset.digest)
    ) {
      return null
    }
    const kind = 'officialBaseline'
    const pe = await readMetadata(original)
    const signature = await readSignature(original)
    return {
      original,
      candidate: {
        kind,
        version,
        product: packageProduct(kind),
        arch: 'win32-x64',
        tag: release.tag_name,
        installerName: asset.name,
        source: asset.browser_download_url,
        repository: expectedRepository(kind),
        origin: 'https://github.com',
        sha256: asset.digest.slice(7),
        apiDigest: asset.digest,
        bytes: asset.size,
        capturedAt: new Date().toISOString(),
        signature: 'signed',
        publisher: OFFICIAL_PUBLISHER_NAME,
        manifestSize: listed.size,
        manifestSha512: listed.sha512,
        manifestDaemonProtocolVersion: readManifestDaemonProtocolVersion(metadata),
        peCompanyName: pe.companyName,
        peProductName: pe.productName,
        peFileVersion: pe.fileVersion,
        peProductVersion: pe.productVersion,
        authenticodePublisher: signature.publisher,
        signatureValid: signature.ok
      }
    }
  }

  async function planManualBackup({ source, version, prior, legacy }) {
    const ordered = (v) => v.replace(/-([ab])(\d+)$/, '-$1.$2')
    if (
      source.lane !== 'a' ||
      compareAppVersions(ordered(version), ordered(source.displayVersion)) < 0
    ) {
      return refuse('A manual installation backup cannot authorize a downgrade.')
    }
    if (legacy) {
      const exists = await lstat(index).catch((error) => {
        if (error.code !== 'ENOENT') {
          throw error
        }
      })
      if (exists || version === source.displayVersion) {
        return refuse('The legacy installation conflicts with existing recovery evidence.')
      }
    } else if (prior.version !== 1 || !/^[a-f0-9]{64}$/.test(prior.installed.sha256)) {
      return refuse('Invalid manual installation proof.')
    }
    return { ok: true, packages: [], manualBackup: true, inventoryDigest: evidenceDigest(prior) }
  }

  async function prepare({ scenario, source, installer, version }) {
    const prior = readEvidence(index)
    const saved = prior === null ? [] : prior.packages
    if (!Array.isArray(saved)) {
      return refuse('Unreadable package inventory.')
    }
    if (!scenario.destructive) {
      return saved.length
        ? refuse('Resolve the previous installation before a fresh install.')
        : { ok: true, packages: [] }
    }
    const kind = scenario.packageKind
    let pkg = saved.find((p) => p.kind === kind)
    if (kind === 'officialBaseline' && !pkg) {
      const sourceDir = dirname(installer)
      const input = await readOriginal(sourceDir, source.displayVersion)
      if (!input) {
        return refuse(
          'Supply the exact official installer, latest.yml and release.json in the adjacent official directory.'
        )
      }
      const { candidate, original } = input
      const checked = await verify(candidate, original, source.displayVersion)
      if (!checked.ok) {
        return checked
      }
      pkg = { ...checked.pkg, installedVersion: source.displayVersion }
      const copied = await acquireOfflinePackage({
        source: original,
        manifest: pkg,
        destDir: dirname(fileFor(pkg)),
        kind
      })
      if (!copied.ok) {
        return copied
      }
    } else if (kind === 'verifiedFork') {
      const current = prior?.installed
      if (scenario.legacy) {
        return planManualBackup({ source, version, prior, legacy: true })
      }
      if (!current || current.version !== source.displayVersion) {
        return refuse('Missing or damaged current installation proof.')
      }
      const repair = current.version === version
      if (repair && sha256Of(await readFile(installer)) !== current.sha256) {
        return refuse('Same version with different installer bytes.')
      }
      if (saved.length) {
        const retained = await verifySet(saved)
        if (!retained.ok) {
          return retained
        }
      }
      if (current.kind === 'manual') {
        return saved.length
          ? { ok: true, packages: saved }
          : planManualBackup({ source, version, prior, legacy: false })
      }
      if (
        current.kind !== 'verifiedFork' ||
        !isForkBVersion(current.version) ||
        !/^[a-f0-9]{64}$/.test(current.sha256)
      ) {
        return refuse('Invalid installed b proof.')
      }
      const retained = await verify(current, fileFor(current), current.version)
      if (!retained.ok) {
        return retained
      }
      if (repair) {
        return { ok: true, packages: saved, repair: true }
      }
      if (isForkBVersion(version) && (compareForkBVersions(version, current.version) ?? -1) <= 0) {
        return refuse('A downgrade requires a verified recovery transaction.')
      }
      pkg = current
    }
    if (!pkg || pkg.kind !== kind) {
      return refuse('Missing rollback package.')
    }
    const packages = []
    for (const entry of [...saved.filter((p) => p.kind !== kind), pkg]) {
      if (!kinds.includes(entry?.kind) || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
        return refuse('Invalid package index.')
      }
      const checked = await verify(
        entry,
        fileFor(entry),
        entry.kind === kind && !entry.point ? source.displayVersion : entry.version
      )
      if (!checked.ok) {
        return checked
      }
      if (
        scenario.operation === 'replaceOfficial' &&
        entry.kind === 'officialBaseline' &&
        entry.version !== source.displayVersion
      ) {
        return refuse('Retained original differs from this installation.')
      }
      packages.push(checked.pkg)
    }
    return { ok: true, packages }
  }

  async function verifyPackages({ targetId }) {
    const inventory = readEvidence(index)
    const packages = inventory?.packages
    const kind =
      targetId === 'official'
        ? 'officialBaseline'
        : targetId === 'previousFork'
          ? 'verifiedFork'
          : null
    if (
      !kind ||
      !Array.isArray(packages) ||
      !packages.some((p) => p.kind === kind) ||
      new Set(packages.map((p) => p.kind)).size !== packages.length
    ) {
      return refuse('The requested rollback package is not inventoried.')
    }
    const checked = await verifySet(packages)
    if (!checked.ok) {
      return checked
    }
    const fork = checked.packages.find((p) => p.kind === 'verifiedFork')
    const current = inventory.installed
    if (!fork || !current) {
      return checked
    }
    const installedTarget = current.version === fork.version && current.sha256 === fork.sha256
    if (targetId === 'official') {
      if (!installedTarget) {
        return checked
      }
      return {
        ...checked,
        packages: checked.packages.filter((p) => p.kind === 'officialBaseline'),
        requiredKinds: ['officialBaseline']
      }
    }
    if (
      inventory.version !== 1 ||
      !/^[a-f0-9]{64}$/.test(current.sha256) ||
      !isForkBVersion(current.version) ||
      !(await verify(current, fileFor(current), current.version)).ok
    ) {
      return refuse('The current b installation has no valid retained installer.')
    }
    const restored = { ...fork }
    delete restored.point
    return {
      ...checked,
      installedTarget,
      installation: {
        sourceVersion: current.version,
        before: evidenceDigest(inventory),
        after: evidenceDigest({ ...inventory, installed: restored })
      }
    }
  }
  async function publishInstalledTarget(state) {
    const plan = state.intent?.installation
    const current = readEvidence(index)
    const verified = await verifyPackages({ targetId: 'previousFork' })
    const pkg = verified.packages?.find((p) => p.kind === 'verifiedFork')
    if (
      !verified.ok ||
      !plan ||
      !pkg ||
      state.targetId !== 'previousFork' ||
      state.attempts?.switch !== 1 ||
      state.intent.source.displayVersion !== plan.sourceVersion ||
      state.target.sha256 !== pkg.sha256 ||
      state.target.version !== pkg.version ||
      state.recoveryPoint.id !== pkg.point.id ||
      state.recoveryPoint.inventoryHash !== pkg.point.inventoryHash ||
      plan.after !== verified.installation?.after ||
      evidenceDigest(current) !== verified.installation.before
    ) {
      return refuse('The installed version and its recovery point no longer match.')
    }
    if (verified.installedTarget && plan.after === verified.installation.before) {
      return { ok: true }
    }
    if (
      plan.before !== verified.installation.before ||
      plan.before !== evidenceDigest(readEvidence(index))
    ) {
      return refuse('The rollback index changed.')
    }
    const installed = { ...pkg }
    delete installed.point
    const saved = writeNewEvidence(index, { ...current, installed }, { overwrite: true })
    if (!saved.ok || evidenceDigest(readEvidence(index)) !== plan.after) {
      return refuse('The rollback index update is incomplete.')
    }
    return { ok: true }
  }
  async function verifySet(packages) {
    const verified = []
    for (const pkg of packages) {
      if (!kinds.includes(pkg?.kind) || !/^[a-f0-9]{64}$/.test(pkg.sha256) || !pkg.point?.id) {
        return refuse('Missing package or paired recovery point.')
      }
      const checked = await verify(pkg, fileFor(pkg), pkg.version)
      if (!checked.ok) {
        return checked
      }
      verified.push(checked.pkg)
    }
    return {
      ok: true,
      packages: verified,
      requiredKinds: verified.map((p) => p.kind),
      checkedAt: new Date().toISOString()
    }
  }
  return {
    prepare,
    verifyPackages,
    verifySet,
    save,
    captureCurrent,
    fileFor,
    verifyInstalled,
    publishInstalledTarget
  }
}
export async function estimateRequiredBytes(packsDir, { readJsonImpl = readEvidence } = {}) {
  const inventory = await readJsonImpl(join(packsDir, 'inventory.json'))
  if (!Array.isArray(inventory?.packages)) {
    return Number.MAX_SAFE_INTEGER
  }
  return (
    inventory.packages.reduce((total, entry) => total + (Number(entry.bytes) || 0), 0) * 2 +
    64 * 1024 * 1024
  )
}
