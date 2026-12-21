import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { FORK_REPOSITORY, shouldBuildPrerelease } from './fork-release-policy.mjs'
import { planPrerelease } from './plan-fork-prerelease.mjs'

const api = { listReleases: async () => [] }
// planPrerelease checks the checked-out HEAD, so the trusted SHA must be this checkout's commit.
const TRUSTED_SHA = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
  windowsHide: true
}).trim()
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
    const plan = await planPrerelease({ env: dispatchEnv, api })
    expect(plan).toMatchObject({
      shouldBuild: true,
      commit: TRUSTED_SHA,
      tag: 'v1.4.214-a1',
      version: '1.4.214-a1',
      baseVersion: '1.4.214'
    })
  })
  it('plan refuses a wrong repository, a foreign base repo and a foreign head repo', async () => {
    expect(
      await planPrerelease({ env: { ...dispatchEnv, GITHUB_REPOSITORY: 'other/orca' }, api })
    ).toMatchObject({ shouldBuild: false })
    expect(
      await planPrerelease({ env: { ...dispatchEnv, BASE_REPO: 'other/orca' }, api })
    ).toMatchObject({ shouldBuild: false })
    await expect(
      planPrerelease({ env: { ...dispatchEnv, HEAD_REPO: 'other/orca' }, api })
    ).rejects.toThrow(/PRs from other forks/)
  })
  it('plan fails on a missing or mismatched requested SHA', async () => {
    await expect(
      planPrerelease({ env: { ...dispatchEnv, REQUESTED_SHA: '' }, api })
    ).rejects.toThrow(/full 40-character SHA/)
    await expect(
      planPrerelease({ env: { ...dispatchEnv, REQUESTED_SHA: 'a'.repeat(40) }, api })
    ).rejects.toThrow(/does not match the merged commit SHA/)
  })
  it('plan still honors the merged-PR source and docs/history guards', async () => {
    const plan = await planPrerelease({ env: pullRequestEnv, api })
    expect(plan).toMatchObject({ shouldBuild: true, commit: TRUSTED_SHA, tag: 'v1.4.214-a1' })
    expect(
      await planPrerelease({ env: { ...pullRequestEnv, PR_MERGED: 'false' }, api })
    ).toMatchObject({ shouldBuild: false })
    expect(
      await planPrerelease({ env: { ...pullRequestEnv, PR_BASE_REF: 'release' }, api })
    ).toMatchObject({ shouldBuild: false })
  })
})
