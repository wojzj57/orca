#!/usr/bin/env node
// Vets the merged PR, classifies docs-only changes and reserves an a number from the release list.

import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  FORK_REPOSITORY,
  classifyPullRequestChanges,
  createReleaseApi,
  formatReleaseTag,
  nextReleaseNumber,
  shouldBuildPrerelease
} from './fork-release-policy.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const SHA_PATTERN = /^[a-f0-9]{40}$/
const BASE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
  }
  process.stdout.write(`${name}=${value}\n`)
}

function git(args) {
  // An upstream release merge can name tens of thousands of paths; Node's 1 MiB default throws ENOBUFS.
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024
  }).trim()
}

// GitHub sets PR-only expressions to empty strings on workflow_dispatch, not to absent variables.
function eventValue(value) {
  return value === '' ? undefined : value
}

export async function planPrerelease({ env = process.env, api, git: readGit = git } = {}) {
  const commit = env.PR_MERGE_SHA || env.REQUESTED_SHA || ''
  if (!SHA_PATTERN.test(commit)) {
    throw new Error('The merged (or requested) commit must be a full 40-character SHA.')
  }
  if (readGit(['rev-parse', 'HEAD']) !== commit) {
    throw new Error('Checkout HEAD does not match the merged commit SHA.')
  }
  const decision = shouldBuildPrerelease({
    repository: eventValue(env.GITHUB_REPOSITORY) ?? FORK_REPOSITORY,
    baseRepository: eventValue(env.BASE_REPO) ?? FORK_REPOSITORY,
    eventName: env.EVENT_NAME,
    action: eventValue(env.PR_ACTION),
    merged: env.PR_MERGED === 'true',
    baseRef: eventValue(env.PR_BASE_REF),
    prereleaseAllowed: env.EVENT_NAME === 'workflow_dispatch'
  })
  if (!decision) {
    return { shouldBuild: false, commit }
  }
  if (env.HEAD_REPO && env.HEAD_REPO !== FORK_REPOSITORY) {
    throw new Error('PRs from other forks cannot trigger a release.')
  }
  const baseVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
  if (!BASE_VERSION_PATTERN.test(baseVersion)) {
    throw new Error(`package.json version ${baseVersion} is not a plain public version.`)
  }

  let changedFiles
  if (env.EVENT_NAME === 'pull_request') {
    // The merge commit's first parent is the base tip; fail closed if the diff cannot be read.
    const base = readGit(['rev-parse', `${commit}^1`])
    changedFiles = readGit([
      'diff',
      '--name-only',
      '--no-renames',
      '--diff-filter=ACDMR',
      base,
      commit
    ])
      .split('\n')
      .filter(Boolean)
  } else {
    changedFiles = ['config/scripts/fork-release/plan-fork-prerelease.mjs']
  }
  const classification = classifyPullRequestChanges(changedFiles)
  if (classification.documentationOnly) {
    return { shouldBuild: false, commit, baseVersion, documentationOnly: true }
  }
  const releaseApi = api ?? createReleaseApi({ token: env.GH_TOKEN })
  const releases = await releaseApi.listReleases()
  const number = nextReleaseNumber({ lane: 'a', baseVersion, releases })
  const tag = formatReleaseTag(baseVersion, 'a', number)
  return {
    shouldBuild: true,
    commit,
    baseVersion,
    tag,
    version: `${baseVersion}-a${number}`,
    documentationOnly: false
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  planPrerelease()
    .then((plan) => {
      output('commit', plan.commit)
      output('tag', plan.tag ?? '')
      output('version', plan.version ?? '')
      output('base_version', plan.baseVersion ?? '')
      output('should_build', String(plan.shouldBuild))
    })
    .catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
}
