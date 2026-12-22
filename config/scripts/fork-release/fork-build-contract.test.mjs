import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import {
  FORK_B_PUBLIC_ASSETS,
  FORK_EVIDENCE_NAME,
  FORK_INSTALLER_NAME,
  FORK_MANIFEST_NAME,
  FORK_SIGNATURE_NAME
} from './fork-release-policy.mjs'
import {
  assertUtcReleaseDate,
  buildAssetPaths,
  resolveBuildSourceTag
} from './fork-build-contract.mjs'
import { buildStableManifestAssets, verifyStableManifestAssets } from './fork-stable-manifest.mjs'
import { verifyForkArtifact } from './verify-fork-artifact.mjs'
import { readPublicationAssets } from './publish-fork-release.mjs'

const WORKFLOW = resolve(
  import.meta.dirname,
  '../../../.github/workflows/fork-windows-promotion.yml'
)
const COMMIT = 'a'.repeat(40)
const OTHER_COMMIT = 'b'.repeat(40)
const BASE = '1.4.313'
const SOURCE_TAG = 'v1.4.313-a3'
const TAG = 'v1.4.313-b10'
const VERSION = '1.4.313-b10'
const RELEASE_DATE = '2026-12-21T00:00:00.000Z'
const INSTALLER = Buffer.from('workflow-fed-b10-installer-bytes')

function workflowPackage() {
  const workflow = parse(readFileSync(WORKFLOW, 'utf8'))
  const job = workflow.jobs.package
  const step = job.steps.find((item) => /build-fork-windows-x64\.mjs/.test(item.run ?? ''))
  const upload = job.steps.find((item) => item.uses?.startsWith('actions/upload-artifact@'))
  return { job, step, upload }
}

function resolveWorkflowEnv(plan) {
  const { job, step } = workflowPackage()
  const env = { ...job.env, ...step.env }
  return Object.fromEntries(
    Object.entries(env).map(([key, value]) => [
      key,
      typeof value === 'string'
        ? value.replace(/\$\{\{ needs\.plan\.outputs\.(\w+) \}\}/g, (_, name) => plan[name])
        : value
    ])
  )
}

function planFor({ tag = TAG, commit = COMMIT, sourceTag = SOURCE_TAG } = {}) {
  return { tag, commit, source_tag: sourceTag, version: tag.slice(1), base_version: BASE }
}

/** The build entry only sees argv expanded from the workflow step's own env. */
function buildArgs(env) {
  const { step } = workflowPackage()
  const match =
    /node (config\/scripts\/fork-release\/build-fork-windows-x64\.mjs) "\$(\w+)" "\$(\w+)"/.exec(
      step.run
    )
  if (!match) {
    throw new Error('Workflow no longer invokes the build entry with two env arguments.')
  }
  return { script: match[1], tag: env[match[2]], commit: env[match[3]] }
}

async function simulatedBuild({ env, plan }) {
  const args = buildArgs(env)
  const dist = mkdtempSync(join(tmpdir(), 'orca-fork-workflow-build-'))
  const handoff = resolveBuildSourceTag({ tag: args.tag, env })
  const { assets } = buildStableManifestAssets({
    tag: args.tag,
    version: handoff.version,
    commit: args.commit,
    sourceTag: handoff.sourceTag,
    installer: INSTALLER,
    releaseDate: assertUtcReleaseDate(RELEASE_DATE)
  })
  for (const [name, content] of Object.entries(assets)) {
    writeFileSync(join(dist, name), content)
  }
  const evidence = {
    tag: args.tag,
    version: handoff.version,
    commit: args.commit,
    target: 'win32-x64-nsis',
    file: FORK_INSTALLER_NAME,
    bytes: INSTALLER.length,
    sha256: createHash('sha256').update(INSTALLER).digest('hex'),
    installerSignature: 'NotSigned',
    installerSigner: '',
    appSignature: 'NotSigned',
    architecture: 'x64',
    publicUpdates: 'disabled',
    updateFeed: 'https://127.0.0.1/fork-updates-disabled/',
    releaseDate: RELEASE_DATE
  }
  writeFileSync(join(dist, FORK_EVIDENCE_NAME), JSON.stringify(evidence, null, 2))
  return { args, handoff, assets, evidence, dist, plan }
}

describe('workflow-to-build handoff contract', () => {
  it('feeds the parsed step env and arguments into the production manifest path', async () => {
    const plan = planFor()
    const env = resolveWorkflowEnv(plan)
    expect(Object.keys(env)).toContain('SOURCE_TAG')
    expect(env).not.toHaveProperty('FORK_PROMOTION_SOURCE_TAG')
    const built = await simulatedBuild({ env, plan })
    expect(built.args.tag).toBe(TAG)
    expect(built.handoff.sourceTag).toBe(SOURCE_TAG)
    expect(await verifyForkArtifact(built.dist, TAG, VERSION, COMMIT, SOURCE_TAG)).toMatchObject({
      tag: TAG,
      bytes: INSTALLER.length
    })
    const { upload } = workflowPackage()
    const expectedPaths = buildAssetPaths('dist', FORK_B_PUBLIC_ASSETS, FORK_EVIDENCE_NAME)
    const uploaded = upload.with.path.trim().split('\n')
    expect(uploaded.sort()).toEqual(Object.values(expectedPaths).sort())
    const publication = readPublicationAssets({
      lane: 'b',
      directory: built.dist,
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      evidence: built.evidence
    })
    expect(Object.values(publication).every((path) => built.dist === resolve(path, '..'))).toBe(
      true
    )
    expect(
      verifyStableManifestAssets({
        assets: built.assets,
        tag: TAG,
        version: VERSION,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        evidence: built.evidence
      }).signaturesVerified
    ).toBe(false)
    expect(built.assets[FORK_SIGNATURE_NAME]).toBeUndefined()
  })
  it('rejects a missing, wrong-lane, cross-base or foreign source before packaging', async () => {
    const env = resolveWorkflowEnv(planFor())
    const missing = { ...env }
    delete missing.SOURCE_TAG
    expect(() => resolveBuildSourceTag({ tag: TAG, env: missing })).toThrow(/SOURCE_TAG/)
    await expect(simulatedBuild({ env: missing, plan: planFor() })).rejects.toThrow(/SOURCE_TAG/)
    await expect(
      verifyForkArtifact(
        (await simulatedBuild({ env: resolveWorkflowEnv(planFor()), plan: planFor() })).dist,
        TAG,
        VERSION,
        COMMIT,
        undefined
      )
    ).rejects.toThrow()
    for (const sourceTag of ['v1.4.313-b9', 'v1.4.314-a1', 'not-a-tag']) {
      const bad = { ...env, SOURCE_TAG: sourceTag }
      expect(() => resolveBuildSourceTag({ tag: TAG, env: bad })).toThrow()
      await expect(simulatedBuild({ env: bad, plan: planFor({ sourceTag }) })).rejects.toThrow()
    }
  })
  it('keeps an independent a build free of a promotion source', () => {
    const env = {
      ORCA_FORK_RELEASE: '1',
      ORCA_BACKGROUND_LAUNCH: '1',
      PACKAGE_TAG: 'v1.4.313-a4',
      EXPECTED_COMMIT: COMMIT
    }
    expect(resolveBuildSourceTag({ tag: env.PACKAGE_TAG, env })).toMatchObject({
      lane: 'a',
      sourceTag: undefined
    })
    expect(() =>
      resolveBuildSourceTag({ tag: env.PACKAGE_TAG, env: { ...env, SOURCE_TAG } })
    ).toThrow(/must not carry/)
  })
  it('rejects an old a tag being used as a b build commit or source identity', () => {
    const env = resolveWorkflowEnv(planFor())
    expect(() => resolveBuildSourceTag({ tag: SOURCE_TAG, env })).toThrow(/must not carry/)
    expect(() =>
      buildStableManifestAssets({
        tag: TAG,
        version: VERSION,
        commit: OTHER_COMMIT,
        sourceTag: SOURCE_TAG,
        installer: INSTALLER,
        releaseDate: RELEASE_DATE
      })
    ).not.toThrow()
    expect(() =>
      verifyStableManifestAssets({
        assets: buildStableManifestAssets({
          tag: TAG,
          version: VERSION,
          commit: COMMIT,
          sourceTag: SOURCE_TAG,
          installer: INSTALLER,
          releaseDate: RELEASE_DATE
        }).assets,
        tag: TAG,
        version: VERSION,
        commit: OTHER_COMMIT,
        sourceTag: SOURCE_TAG
      })
    ).toThrow(/source|commit/i)
  })
  it('reads releaseDate as a standard UTC string across YAML and JSON parsers', () => {
    expect(assertUtcReleaseDate(RELEASE_DATE)).toBe(RELEASE_DATE)
    expect(new Date(RELEASE_DATE).toISOString()).toBe(RELEASE_DATE)
    expect(JSON.parse(JSON.stringify({ releaseDate: RELEASE_DATE })).releaseDate).toBe(RELEASE_DATE)
    const { assets } = buildStableManifestAssets({
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      installer: INSTALLER,
      releaseDate: RELEASE_DATE
    })
    const manifest = parse(assets[FORK_MANIFEST_NAME].toString('utf8'))
    expect(manifest.releaseDate).toBe(RELEASE_DATE)
    expect(new Date(manifest.releaseDate).toISOString()).toBe(RELEASE_DATE)
    for (const value of ['2026-12-21T00:00:00Z', '2026-12-21T00:00:00+08:00', '2026-12-21']) {
      expect(() => assertUtcReleaseDate(value)).toThrow(/UTC ISO 8601/)
      expect(() =>
        buildStableManifestAssets({
          tag: TAG,
          version: VERSION,
          commit: COMMIT,
          sourceTag: SOURCE_TAG,
          installer: INSTALLER,
          releaseDate: value
        })
      ).toThrow(/UTC ISO 8601/)
    }
  })
  it('supports an injected update source provider without weakening asset checks', () => {
    const { assets } = buildStableManifestAssets({
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      installer: INSTALLER,
      releaseDate: RELEASE_DATE
    })
    const seen = []
    verifyStableManifestAssets({
      assets,
      tag: TAG,
      version: VERSION,
      commit: COMMIT,
      sourceTag: SOURCE_TAG,
      sourceProvider: (binding) => seen.push(binding)
    })
    expect(seen).toEqual([{ tag: TAG, version: VERSION, commit: COMMIT, sourceTag: SOURCE_TAG }])
    expect(() =>
      verifyStableManifestAssets({
        assets,
        tag: TAG,
        version: VERSION,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        sourceProvider: 'arbitrary-url'
      })
    ).toThrow(/Unknown update source provider/)
    expect(() =>
      verifyStableManifestAssets({
        assets: { ...assets, [FORK_MANIFEST_NAME]: Buffer.from('version: 1.4.313-b10\n') },
        tag: TAG,
        version: VERSION,
        commit: COMMIT,
        sourceTag: SOURCE_TAG,
        sourceProvider: () => {}
      })
    ).toThrow()
  })
})
