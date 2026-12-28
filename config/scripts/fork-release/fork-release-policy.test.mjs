import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FORK_REPOSITORY,
  assertBuildEvidence,
  assertEventContext,
  assertPromotionSource,
  assertReleaseIdentity,
  buildReleaseNotes,
  classifyPullRequestChanges,
  compareReleaseTags,
  formatReleaseTag,
  isDocumentationOnlyPath,
  nextReleaseNumber,
  parseReleaseTag,
  shouldBuildPrerelease,
  shouldMarkLatest
} from './fork-release-policy.mjs'
import {
  createSimulatedApi,
  simulatePublication,
  summarizeState
} from './simulate-fork-release.mjs'
import { collectWorkflowProblems } from './fork-release-workflows.mjs'
import { collectForkPackagingProblems } from './verify-fork-release-config.mjs'
import {
  bareModuleSpecifiers,
  collectBootstrapModuleProblems
} from './bootstrap-module-resolution.mjs'

describe('static CI and packaging gates', () => {
  it('parses both workflows with no invariant problems', async () => {
    const { problems, found } = await collectWorkflowProblems()
    expect(found).toEqual(['fork-windows-prerelease.yml', 'fork-windows-promotion.yml'])
    expect(problems).toEqual([])
  })
  it.each([
    ['fork-windows-promotion.yml', 'package'],
    ['fork-windows-prerelease.yml', 'publish'],
    ['fork-windows-promotion.yml', 'publish']
  ])('rejects missing or late dependency steps in %s:%s', async (name, jobId) => {
    const { parse } = await import('yaml')
    const directory = resolve(import.meta.dirname, '../../../.github/workflows')
    const source = readFileSync(join(directory, name), 'utf8')
    const workflow = parse(source)
    const job = workflow.jobs[jobId]
    const steps = job.steps
    const install = steps.find(
      (step) => step.run === 'pnpm install --frozen-lockfile --ignore-scripts'
    )
    const setup = steps.find((step) => step.uses === 'pnpm/setup@v2')
    for (const required of jobId === 'package' ? [install] : [install, setup]) {
      const remaining = steps.filter((step) => step !== required)
      for (const invalid of [remaining, [...remaining, required]]) {
        job.steps = invalid
        const { problems } = await collectWorkflowProblems({
          bootstrapProblems: () => ({ problems: [] }),
          loadParser: async () => (text) => (text === source ? workflow : parse(text))
        })
        const reason =
          jobId === 'publish'
            ? 'set up pnpm and install frozen dependencies before publication.'
            : invalid === remaining
              ? 'build entry needs a frozen-lockfile install before it.'
              : 'frozen-lockfile install must precede the build entry.'
        expect(problems).toContain(`${name}:${jobId}: ${reason}`)
      }
    }
  })
  it('rejects a pre-install step importing a workspace package', async () => {
    const { problems } = await collectWorkflowProblems({
      bootstrapProblems: ({ scripts }) => ({
        problems: scripts.map((script) =>
          bareModuleSpecifiers("import { runProcessSync } from '@orca/process-host'").length
            ? `${script}: ${bareModuleSpecifiers("import { runProcessSync } from '@orca/process-host'").join(', ')}`
            : ''
        )
      })
    })
    expect(problems[0]).toContain('prepare-windows-build-env.mjs')
  })
  it('imports the real pre-install script in an isolated checkout with no dependencies', () => {
    const { problems } = collectBootstrapModuleProblems({
      root: resolve(import.meta.dirname, '../../..')
    })
    expect(problems).toEqual([])
  })
  it('accepts the inert update feed and rejects an upstream GitHub publish target', () => {
    const config = {
      publish: { provider: 'generic', url: 'https://127.0.0.1/fork-updates-disabled/' },
      win: {
        appId: 'com.wojzj57.orca',
        verifyUpdateCodeSignature: false,
        signtoolOptions: { sign: () => {} },
        extraResources: [
          { from: 'resources/orca-fork-identity.json', to: 'orca-fork-identity.json' }
        ]
      },
      appId: 'com.stablyai.orca',
      nsis: { artifactName: 'orca-windows-setup.${ext}' },
      extraMetadata: { version: '1.4.313-a1' }
    }
    const env = { ORCA_FORK_RELEASE: '1' }
    expect(collectForkPackagingProblems({ config, env })).toEqual([])
    expect(
      collectForkPackagingProblems({
        config: { ...config, publish: { provider: 'github', owner: 'stablyai', repo: 'orca' } },
        env
      }).length
    ).toBeGreaterThan(0)
    expect(
      collectForkPackagingProblems({ config, env: { ...env, ORCA_WINDOWS_ARM64_BUILD: '1' } })
    ).toContain('Only Windows x64 NSIS packages are supported.')
  })
})

const COMMIT = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const HASH = 'c'.repeat(64)

describe('trigger matrix', () => {
  const base = {
    repository: FORK_REPOSITORY,
    baseRepository: FORK_REPOSITORY,
    eventName: 'pull_request',
    action: 'closed',
    merged: true,
    baseRef: 'main'
  }
  it('builds only a merged PR on the fork main', () => {
    expect(shouldBuildPrerelease(base)).toBe(true)
    expect(shouldBuildPrerelease({ ...base, merged: false })).toBe(false)
    expect(shouldBuildPrerelease({ ...base, action: 'opened' })).toBe(false)
    expect(shouldBuildPrerelease({ ...base, baseRef: 'release' })).toBe(false)
    expect(shouldBuildPrerelease({ ...base, repository: 'stablyai/orca' })).toBe(false)
    expect(shouldBuildPrerelease({ ...base, baseRepository: 'other/orca' })).toBe(false)
    expect(shouldBuildPrerelease({ ...base, eventName: 'workflow_run' })).toBe(false)
  })
  it('allows a manual dispatch only when explicitly enabled', () => {
    expect(shouldBuildPrerelease({ ...base, eventName: 'workflow_dispatch' })).toBe(false)
    expect(
      shouldBuildPrerelease({ ...base, eventName: 'workflow_dispatch', prereleaseAllowed: true })
    ).toBe(true)
  })
  it('rejects foreign repository and non-GitHub contexts', () => {
    expect(() =>
      assertEventContext({ repository: 'stablyai/orca', eventName: 'pull_request' })
    ).toThrow()
    expect(() =>
      assertEventContext({
        repository: FORK_REPOSITORY,
        eventName: 'workflow_dispatch',
        ref: 'refs/heads/dev',
        serverUrl: 'https://github.com',
        apiUrl: 'https://api.github.com'
      })
    ).toThrow()
    expect(() =>
      assertEventContext({
        repository: FORK_REPOSITORY,
        eventName: 'workflow_dispatch',
        ref: 'refs/heads/main',
        serverUrl: 'https://evil.example',
        apiUrl: 'https://api.github.com'
      })
    ).toThrow()
    expect(() =>
      assertEventContext({
        repository: FORK_REPOSITORY,
        eventName: 'pull_request_target',
        ref: 'refs/pull/1/merge',
        serverUrl: 'https://github.com',
        apiUrl: 'https://api.github.com'
      })
    ).toThrow()
  })
})

describe('documentation-only classification', () => {
  it('keeps a number unspent for docs-only changes and builds mixed changes', () => {
    expect(classifyPullRequestChanges(['docs/fork.md', 'README.zh-CN.md']).documentationOnly).toBe(
      true
    )
    expect(classifyPullRequestChanges(['docs/fork.md', 'src/main/a.ts']).documentationOnly).toBe(
      false
    )
    expect(classifyPullRequestChanges([]).documentationOnly).toBe(false)
    expect(classifyPullRequestChanges(['.github/workflows/pr.yml']).documentationOnly).toBe(false)
    expect(isDocumentationOnlyPath('.notes/research.md')).toBe(true)
  })
  it('treats packaged Markdown inputs as code changes', () => {
    for (const file of [
      'resources/skills/foo.md',
      'resources/plugins/launch/guide.mdx',
      'resources/onboarding/feature-wall/notes.txt',
      'skills/foo/README.md',
      'src/renderer/a.MD'
    ]) {
      expect(isDocumentationOnlyPath(file)).toBe(false)
      expect(classifyPullRequestChanges([file]).documentationOnly).toBe(false)
    }
    expect(isDocumentationOnlyPath('src/lib/README.md')).toBe(false)
    expect(isDocumentationOnlyPath('README.md')).toBe(true)
  })
})

describe('numbering and promotion', () => {
  const releases = (...tags) => tags.map((tag_name) => ({ tag_name }))
  it('counts a and b independently and resets on a new base', () => {
    const list = releases(
      'v1.4.313-a1',
      'v1.4.313-a3',
      'v1.4.313-b2',
      'v1.4.314-a1',
      'v1.4.314-b1',
      'v1.4.312-b9'
    )
    expect(nextReleaseNumber({ lane: 'a', baseVersion: '1.4.313', releases: list })).toBe(4)
    expect(nextReleaseNumber({ lane: 'b', baseVersion: '1.4.313', releases: list })).toBe(3)
    expect(nextReleaseNumber({ lane: 'a', baseVersion: '1.4.315', releases: list })).toBe(1)
    expect(nextReleaseNumber({ lane: 'b', baseVersion: '1.4.315', releases: list })).toBe(1)
  })
  it('orders b10 after b9 numerically', () => {
    expect(compareReleaseTags('v1.4.313-b9', 'v1.4.313-b10')).toBeLessThan(0)
    expect(['v1.4.313-b10', 'v1.4.313-a2', 'v1.4.313-b9'].sort(compareReleaseTags)).toEqual([
      'v1.4.313-a2',
      'v1.4.313-b9',
      'v1.4.313-b10'
    ])
    expect(
      nextReleaseNumber({
        lane: 'b',
        baseVersion: '1.4.313',
        releases: releases('v1.4.313-b9', 'v1.4.313-b10')
      })
    ).toBe(11)
  })
  it('parses and formats identity without leading zeros', () => {
    expect(parseReleaseTag('v1.4.313-a3')).toEqual({
      tag: 'v1.4.313-a3',
      baseVersion: '1.4.313',
      lane: 'a',
      number: 3,
      version: '1.4.313-a3'
    })
    expect(parseReleaseTag('v1.4.313-a03')).toBeNull()
    expect(parseReleaseTag('v1.4.313-block-1')).toBeNull()
    expect(formatReleaseTag('1.4.313', 'b', 10)).toBe('v1.4.313-b10')
    expect(() => formatReleaseTag('1.4.313', 'b', 0)).toThrow()
  })
  it('binds a promotion to a verified a release on the same base', () => {
    expect(
      assertPromotionSource({
        selected: { tag_name: 'v1.4.313-a3', draft: false, prerelease: true },
        commit: COMMIT,
        baseVersion: '1.4.313',
        prereleaseVerified: true
      }).version
    ).toBe('1.4.313-a3')
    expect(() =>
      assertPromotionSource({
        selected: { tag_name: 'v1.4.313-a3', draft: false, prerelease: true },
        commit: COMMIT,
        baseVersion: '1.4.314',
        prereleaseVerified: true
      })
    ).toThrow(/does not match/)
    expect(() =>
      assertPromotionSource({
        selected: { tag_name: 'v1.4.313-b1', draft: false, prerelease: false },
        commit: COMMIT,
        baseVersion: '1.4.313',
        prereleaseVerified: true
      })
    ).toThrow(/a-series/)
    expect(() =>
      assertPromotionSource({
        selected: { tag_name: 'v1.4.313-a3', draft: false, prerelease: true },
        commit: COMMIT,
        baseVersion: '1.4.313',
        prereleaseVerified: false
      })
    ).toThrow(/verified/)
  })
  it('marks only the newest b release as Latest for its verified a source', () => {
    const list = [
      { tag_name: 'v1.4.313-a1', draft: false, prerelease: true },
      { tag_name: 'v1.4.313-b1', draft: false, prerelease: false }
    ]
    const opts = {
      lane: 'b',
      baseVersion: '1.4.313',
      tag: 'v1.4.313-b2',
      releases: list,
      sourceTag: 'v1.4.313-a1'
    }
    expect(shouldMarkLatest(opts)).toBe(true)
    expect(
      shouldMarkLatest({
        ...opts,
        tag: 'v1.4.313-b1',
        releases: [...list, { tag_name: 'v1.4.313-b2', draft: false, prerelease: false }]
      })
    ).toBe(false)
    expect(shouldMarkLatest({ ...opts, lane: 'a', tag: 'v1.4.313-a2' })).toBe(false)
    expect(shouldMarkLatest({ ...opts, baseVersion: '1.4.314', tag: 'v1.4.314-b1' })).toBe(false)
    expect(shouldMarkLatest({ ...opts, sourceTag: 'v1.4.314-a1' })).toBe(false)
    expect(shouldMarkLatest({ ...opts, sourceTag: 'v1.4.313-b1' })).toBe(false)
    expect(shouldMarkLatest({ ...opts, sourceTag: undefined })).toBe(false)
  })
})

describe('asset and evidence validation', () => {
  const notes = buildReleaseNotes({
    version: '1.4.313-a1',
    commit: COMMIT,
    sha256: HASH,
    lane: 'a'
  })
  const release = {
    tag_name: 'v1.4.313-a1',
    target_commitish: COMMIT,
    prerelease: true,
    body: notes,
    assets: [
      {
        name: 'orca-windows-setup.exe',
        state: 'uploaded',
        size: 4096,
        digest: `sha256:${HASH}`,
        browser_download_url:
          'https://github.com/wojzj57/orca/releases/download/v1.4.313-a1/orca-windows-setup.exe'
      }
    ]
  }
  const evidence = {
    tag: 'v1.4.313-a1',
    version: '1.4.313-a1',
    commit: COMMIT,
    target: 'win32-x64-nsis',
    file: 'orca-windows-setup.exe',
    bytes: 4096,
    sha256: HASH,
    installerSignature: 'NotSigned'
  }
  it('accepts a consistent release and evidence pair', () => {
    expect(
      assertReleaseIdentity(release, {
        tag: 'v1.4.313-a1',
        commit: COMMIT,
        version: '1.4.313-a1',
        lane: 'a',
        sha256: HASH,
        bytes: 4096
      }).name
    ).toBe('orca-windows-setup.exe')
    expect(
      assertBuildEvidence({
        evidence,
        tag: 'v1.4.313-a1',
        version: '1.4.313-a1',
        commit: COMMIT,
        sha256: HASH,
        bytes: 4096
      }).bytes
    ).toBe(4096)
  })
  it('blocks a version/tag/commit mismatch and a wrong prerelease flag', () => {
    expect(() =>
      assertReleaseIdentity(
        { ...release, prerelease: false },
        {
          tag: 'v1.4.313-a1',
          commit: COMMIT,
          version: '1.4.313-a1',
          lane: 'a',
          sha256: HASH,
          bytes: 4096
        }
      )
    ).toThrow(/prerelease/)
    expect(() =>
      assertReleaseIdentity(release, {
        tag: 'v1.4.313-a1',
        commit: OTHER,
        version: '1.4.313-a1',
        lane: 'a',
        sha256: HASH,
        bytes: 4096
      })
    ).toThrow(/points at/)
    expect(() =>
      assertBuildEvidence({
        evidence: { ...evidence, sha256: 'd'.repeat(64) },
        tag: 'v1.4.313-a1',
        version: '1.4.313-a1',
        commit: COMMIT,
        sha256: HASH,
        bytes: 4096
      })
    ).toThrow(/does not match/)
    expect(() =>
      assertBuildEvidence({
        evidence: { ...evidence, installerSignature: 'Valid' },
        tag: 'v1.4.313-a1',
        version: '1.4.313-a1',
        commit: COMMIT,
        sha256: HASH,
        bytes: 4096
      })
    ).toThrow(/Unsigned-only/)
  })
  it('blocks asset hash, size, extra assets and foreign download URLs', () => {
    const opts = {
      tag: 'v1.4.313-a1',
      commit: COMMIT,
      version: '1.4.313-a1',
      lane: 'a',
      sha256: HASH,
      bytes: 4096
    }
    expect(() =>
      assertReleaseIdentity(
        { ...release, assets: [{ ...release.assets[0], digest: `sha256:${'d'.repeat(64)}` }] },
        opts
      )
    ).toThrow(/digest/)
    expect(() =>
      assertReleaseIdentity(
        { ...release, assets: [...release.assets, { ...release.assets[0], name: 'extra.exe' }] },
        opts
      )
    ).toThrow(/exact a-lane asset set/)
    expect(() =>
      assertReleaseIdentity(
        {
          ...release,
          assets: [
            {
              ...release.assets[0],
              browser_download_url: 'https://evil.example/orca-windows-setup.exe'
            }
          ]
        },
        opts
      )
    ).toThrow(/download URL/)
  })
})

describe('offline simulated publication', () => {
  it('repackages the selected a commit as b1 and b2 with distinct bytes, never overwriting a assets', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'happy' })
    const a = []
    for (let i = 0; i < 5; i += 1) {
      a.push(
        await simulatePublication({
          api,
          state,
          lane: 'a',
          baseVersion: '1.4.313',
          commit: COMMIT,
          artifactDir: '.notes/sim/test/artifacts'
        })
      )
    }
    const b1 = await simulatePublication({
      api,
      state,
      lane: 'b',
      baseVersion: '1.4.313',
      commit: COMMIT,
      sourceTag: 'v1.4.313-a3',
      artifactDir: '.notes/sim/test/artifacts'
    })
    const b2 = await simulatePublication({
      api,
      state,
      lane: 'b',
      baseVersion: '1.4.313',
      commit: COMMIT,
      sourceTag: 'v1.4.313-a5',
      artifactDir: '.notes/sim/test/artifacts'
    })
    expect([b1.tag, b2.tag]).toEqual(['v1.4.313-b1', 'v1.4.313-b2'])
    expect(b1.sha256).not.toBe(a[2].sha256)
    expect(b2.sha256).not.toBe(a[4].sha256)
    expect(b1.sha256).not.toBe(b2.sha256)
    const summary = summarizeState(state)
    expect(summary.tags).toEqual([...a.map((item) => item.tag), 'v1.4.313-b1', 'v1.4.313-b2'])
    expect(summary.prerelease).toHaveLength(5)
    expect(summary.uploads).toBe(5 + 3 + 3)
    expect(summary.drafts).toEqual([])
    expect(summary.errors).toEqual([])
    expect(state.uploads.filter((upload) => upload.tag.startsWith('v1.4.313-a'))).toHaveLength(5)
    for (const tag of ['v1.4.313-b1', 'v1.4.313-b2']) {
      expect(
        state.uploads
          .filter((upload) => upload.tag === tag)
          .map((upload) => upload.name)
          .sort()
      ).toEqual(['SHA256SUMS', 'latest.yml', 'orca-windows-setup.exe'])
    }
    expect(state.downloadChecks.filter((check) => check.readBack)).toHaveLength(11)
  })
  it('is idempotent on a repeat run of the same tag and rejects a tag pointing at another commit', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'idempotent' })
    await simulatePublication({
      api,
      state,
      lane: 'a',
      baseVersion: '1.4.313',
      commit: COMMIT,
      artifactDir: '.notes/sim/idempotent/artifacts'
    })
    const before = state.uploads.length
    const { publish } = await import('./publish-fork-release.mjs')
    await publish({
      api,
      lane: 'a',
      tag: 'v1.4.313-a1',
      version: '1.4.313-a1',
      baseVersion: '1.4.313',
      commit: COMMIT,
      bytes: 4096,
      digest: state.uploads[0].digest.slice(7),
      notes: buildReleaseNotes({
        version: '1.4.313-a1',
        commit: COMMIT,
        sha256: state.uploads[0].digest.slice(7),
        lane: 'a'
      }),
      installer: '.notes/sim/idempotent/artifacts/v1.4.313-a1/orca-windows-setup.exe'
    })
    expect(state.uploads.length).toBe(before)
    state.tags['refs/tags/v1.4.313-a2'] = {
      ref: 'refs/tags/v1.4.313-a2',
      object: { type: 'commit', sha: OTHER }
    }
    await expect(
      publish({
        api,
        lane: 'a',
        tag: 'v1.4.313-a2',
        version: '1.4.313-a2',
        baseVersion: '1.4.313',
        commit: COMMIT,
        bytes: 4096,
        digest: state.uploads[0].digest.slice(7),
        notes: '',
        installer: '.notes/sim/idempotent/artifacts/v1.4.313-a1/orca-windows-setup.exe'
      })
    ).rejects.toThrow(/points at another commit/)
  })
  it('fails closed on a transient API outage without publishing a partial release', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'api-failure' })
    await expect(
      simulatePublication({
        api,
        state,
        lane: 'a',
        baseVersion: '1.4.313',
        commit: COMMIT,
        artifactDir: '.notes/sim/failure/artifacts'
      })
    ).rejects.toThrow(/503|API/)
    expect(state.releases).toHaveLength(0)
    expect(state.uploads).toHaveLength(0)
  })
  it('refuses an a series b source and a different-base promotion', async () => {
    const { api, state } = createSimulatedApi({ scenario: 'promotion' })
    for (let i = 0; i < 3; i += 1) {
      await simulatePublication({
        api,
        state,
        lane: 'a',
        baseVersion: '1.4.313',
        commit: COMMIT,
        artifactDir: '.notes/sim/promotion/artifacts'
      })
    }
    await expect(
      simulatePublication({
        api,
        state,
        lane: 'b',
        baseVersion: '1.4.314',
        commit: OTHER,
        sourceTag: 'v1.4.313-a3',
        artifactDir: '.notes/sim/promotion/artifacts'
      })
    ).rejects.toThrow()
    await expect(
      simulatePublication({
        api,
        state,
        lane: 'b',
        baseVersion: '1.4.313',
        commit: COMMIT,
        sourceTag: 'v1.4.313-a99',
        artifactDir: '.notes/sim/promotion/artifacts'
      })
    ).rejects.toThrow()
  })
})
