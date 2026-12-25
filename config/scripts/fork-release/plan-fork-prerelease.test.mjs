import { describe, expect, it } from 'vitest'
import { FORK_REPOSITORY, shouldBuildPrerelease } from './fork-release-policy.mjs'
import { planPrerelease } from './plan-fork-prerelease.mjs'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const api = { listReleases: async () => [] }
const ROOT = join(import.meta.dirname, '..', '..', '..')
const BASE_VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const PRERELEASE_TAG = `v${BASE_VERSION}-a1`
const TRUSTED_SHA = 'a'.repeat(40)
// Decouple the plan from the checkout's real history, parents and working-tree contents.
const git = (args) => {
  if (args[0] === 'rev-parse' && args[1] === 'HEAD') {
    return TRUSTED_SHA
  }
  if (args[0] === 'rev-parse' && args[1] === `${TRUSTED_SHA}^1`) {
    return 'b'.repeat(40)
  }
  if (args[0] === 'diff') {
    return 'src/main/index.ts'
  }
  throw new Error(`Unexpected git call: ${args.join(' ')}`)
}
// GitHub sets PR-only expressions to empty strings on workflow_dispatch, not to absent variables.
const dispatchEnv = {
  GITHUB_REPOSITORY: FORK_REPOSITORY,
  PR_ACTION: '',
  PR_MERGED: '',
  PR_BASE_REF: '',
  PR_MERGE_SHA: '',
  HEAD_REPO: '',
  BASE_REPO: '',
  REQUESTED_SHA: TRUSTED_SHA,
  EVENT_NAME: 'workflow_dispatch'
}
const pullRequestEnv = {
  GITHUB_REPOSITORY: FORK_REPOSITORY,
  PR_ACTION: 'closed',
  PR_MERGED: 'true',
  PR_BASE_REF: 'main',
  PR_MERGE_SHA: TRUSTED_SHA,
  HEAD_REPO: FORK_REPOSITORY,
  BASE_REPO: FORK_REPOSITORY,
  REQUESTED_SHA: '',
  EVENT_NAME: 'pull_request'
}
const plan = (env) => planPrerelease({ env, api, git })

describe('manual rebuild of a trusted fork commit', () => {
  it('keeps the policy guard for an empty or foreign base repository', () => {
    const base = {
      repository: FORK_REPOSITORY,
      baseRepository: FORK_REPOSITORY,
      eventName: 'workflow_dispatch',
      prereleaseAllowed: true
    }
    expect(shouldBuildPrerelease(base)).toBe(true)
    expect(shouldBuildPrerelease({ ...base, baseRepository: '' })).toBe(false)
    expect(shouldBuildPrerelease({ ...base, baseRepository: 'other/orca' })).toBe(false)
    expect(shouldBuildPrerelease({ ...base, repository: 'other/orca' })).toBe(false)
  })
  it('plan builds a trusted dispatch commit from the real empty-string PR env', async () => {
    expect(await plan(dispatchEnv)).toMatchObject({
      shouldBuild: true,
      commit: TRUSTED_SHA,
      tag: PRERELEASE_TAG,
      version: `${BASE_VERSION}-a1`,
      baseVersion: BASE_VERSION
    })
  })
  it('plan refuses a wrong repository, a foreign base repo and a foreign head repo', async () => {
    expect(await plan({ ...dispatchEnv, GITHUB_REPOSITORY: 'other/orca' })).toMatchObject({
      shouldBuild: false
    })
    expect(await plan({ ...dispatchEnv, BASE_REPO: 'other/orca' })).toMatchObject({
      shouldBuild: false
    })
    await expect(plan({ ...dispatchEnv, HEAD_REPO: 'other/orca' })).rejects.toThrow(
      /PRs from other forks/
    )
  })
  it('plan fails on a missing or mismatched requested SHA', async () => {
    await expect(plan({ ...dispatchEnv, REQUESTED_SHA: '' })).rejects.toThrow(
      /full 40-character SHA/
    )
    await expect(plan({ ...dispatchEnv, REQUESTED_SHA: 'c'.repeat(40) })).rejects.toThrow(
      /does not match the merged commit SHA/
    )
  })
  it('plan still honors the merged-PR source and docs/history guards', async () => {
    expect(await plan(pullRequestEnv)).toMatchObject({
      shouldBuild: true,
      commit: TRUSTED_SHA,
      tag: PRERELEASE_TAG
    })
    expect(await plan({ ...pullRequestEnv, PR_MERGED: 'false' })).toMatchObject({
      shouldBuild: false
    })
    expect(await plan({ ...pullRequestEnv, PR_BASE_REF: 'release' })).toMatchObject({
      shouldBuild: false
    })
  })
  it('classifies a release-merge diff larger than the default exec buffer', async () => {
    const paths = Array.from({ length: 21139 }, (_, i) => `src/main/generated/file-${i}.ts`)
    const bigGit = (args) => {
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') {
        return TRUSTED_SHA
      }
      if (args[0] === 'rev-parse' && args[1] === `${TRUSTED_SHA}^1`) {
        return 'b'.repeat(40)
      }
      if (args[0] === 'diff') {
        return paths.join('\n')
      }
      throw new Error(`Unexpected git call: ${args.join(' ')}`)
    }
    expect(await planPrerelease({ env: pullRequestEnv, api, git: bigGit })).toMatchObject({
      shouldBuild: true,
      tag: PRERELEASE_TAG
    })
  })
  it('a shallow checkout with no parent makes the PR-event diff gate fail closed', async () => {
    const shallowGit = (args) =>
      args[0] === 'rev-parse' && args[1] === 'HEAD'
        ? TRUSTED_SHA
        : (() => {
            throw new Error(`fatal: ambiguous argument '${args[1]}'`)
          })()
    await expect(planPrerelease({ env: pullRequestEnv, api, git: shallowGit })).rejects.toThrow()
  })
})
