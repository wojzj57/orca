import { createHash } from 'node:crypto'
import type { Repo } from '../../../shared/repository/repo-types'
import type { ForgeTaskProvider } from '../../../shared/work-items/forge-task'
import type {
  ForgeReviewBaseArgs,
  ForgeReviewBaseResult
} from '../../../shared/work-items/forge-review-start-point'
import { parseCnbRepository } from '../../../shared/cnb/identity/cnb-repository'
import {
  isGongfengProjectPath,
  parseGongfengRemote
} from '../../../shared/gongfeng/gongfeng-remote'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { isSafeForgePushTargetRemoteUrl } from '../../../shared/git/remotes/git-push-target-validation'
import { getDedicatedForgeReviewRemoteName } from '../../git/remotes/worktree-push-target-setup'
import { fetchCompareBaseRefWithLocalFallback } from '../../git/remotes/compare-base-ref-fetch'
import { REVIEW_HEAD_FETCH_TIMEOUT_MS } from '../../../shared/worktree/hosted-review/review-head-tracking-ref'
import type { LocalProjectGitExecOptions } from '../execution-host/project-runtime-git-options'

function forgeRemotePath(provider: ForgeTaskProvider, remote: string): string | null {
  if (provider === 'cnb') {
    return parseCnbRepository(remote)?.path ?? null
  }
  return parseGongfengRemote(remote)
}

/** Only canonical provider hosts may supply a review's Git fetch source. */
export function forgeReviewSourceUrl(provider: ForgeTaskProvider, rawUrl: string): string | null {
  if (provider !== 'cnb' && provider !== 'gongfeng') {
    return null
  }
  const host = provider === 'cnb' ? 'cnb.cool' : 'git.woa.com'
  const match = new RegExp(
    `^https://${host.replaceAll('.', '\\.')}/([^?#@\\s]+?)(?:\\.git)?/?$`,
    'i'
  ).exec(rawUrl)
  if (!match) {
    return null
  }
  const path = forgeRemotePath(provider, rawUrl)
  if (!path || (provider === 'gongfeng' && !isGongfengProjectPath(path))) {
    return null
  }
  return `https://${host}/${path}.git`
}

export async function resolveForgeReviewStartPoint(
  repo: Repo,
  args: ForgeReviewBaseArgs,
  gitOptions: LocalProjectGitExecOptions
): Promise<ForgeReviewBaseResult> {
  if (args.provider !== 'cnb' && args.provider !== 'gongfeng') {
    return { error: 'Unsupported review provider.' }
  }
  const sourceUrl = forgeReviewSourceUrl(args.provider, args.sourceCloneUrl)
  const registeredRemote = repo.gitRemoteIdentity
  const registeredPath = registeredRemote
    ? forgeRemotePath(args.provider, registeredRemote.remoteUrl)
    : null
  if (!sourceUrl || !registeredPath) {
    return { error: 'The review source or registered repository does not belong to this provider.' }
  }
  if (!/^[1-9][0-9]{0,15}$/.test(args.reviewNumber)) {
    return { error: 'The review identifier is invalid.' }
  }
  if (!/^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/.test(args.sourceSha)) {
    return { error: 'The review has no valid source commit.' }
  }
  const gitExec = (gitArgs: string[], timeout?: number) =>
    gitExecFileAsync(gitArgs, { ...gitOptions, ...(timeout ? { timeout } : {}) })
  const sourceBranch = args.sourceBranch.trim()
  try {
    await gitExec(['check-ref-format', `refs/heads/${sourceBranch}`])
    if (args.targetBranch) {
      await gitExec(['check-ref-format', `refs/heads/${args.targetBranch}`])
    }
  } catch {
    return { error: 'The review branch name is invalid.' }
  }
  if (!sourceBranch || sourceBranch.startsWith('-')) {
    return { error: 'The review branch name is invalid.' }
  }
  const remoteName = registeredRemote!.remoteName
  if (
    !remoteName ||
    remoteName.startsWith('-') ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remoteName)
  ) {
    return { error: 'The registered Git remote is invalid.' }
  }
  let registeredUrl: string
  try {
    registeredUrl = (await gitExec(['config', '--get', `remote.${remoteName}.url`])).stdout.trim()
  } catch {
    return { error: 'The registered Git remote is unavailable.' }
  }
  if (forgeRemotePath(args.provider, registeredUrl) !== registeredPath) {
    return { error: 'The registered Git remote has changed. Refresh the repository and retry.' }
  }
  const sourcePath = forgeRemotePath(args.provider, sourceUrl)!
  const sameRepository = registeredPath === sourcePath
  const sourceTransportUrl = /^(?:git@|ssh:\/\/git@)/i.test(registeredUrl)
    ? `git@${args.provider === 'cnb' ? 'cnb.cool' : 'git.woa.com'}:${sourcePath}.git`
    : sourceUrl
  const fetchSource = sameRepository ? remoteName : sourceTransportUrl
  const refKey = createHash('sha256')
    .update(`${args.provider}\0${sourceUrl}\0${args.reviewNumber}\0${sourceBranch}`)
    .digest('hex')
    .slice(0, 24)
  const localRef = `refs/orca/forge-review/${args.provider}/${refKey}`
  try {
    await gitExec(
      ['fetch', '--no-tags', fetchSource, `+refs/heads/${sourceBranch}:${localRef}`],
      REVIEW_HEAD_FETCH_TIMEOUT_MS
    )
  } catch (error) {
    return {
      error: `Could not fetch review source: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
    }
  }
  let actualSha: string
  try {
    actualSha = (await gitExec(['rev-parse', '--verify', `${localRef}^{commit}`])).stdout.trim()
  } catch {
    return { error: 'The review source commit could not be resolved after fetch.' }
  }
  if (actualSha.toLowerCase() !== args.sourceSha.toLowerCase()) {
    return { error: 'The review source branch has changed. Refresh the task and retry.' }
  }
  const compareBaseRef = args.targetBranch
    ? `refs/remotes/${remoteName}/${args.targetBranch}`
    : undefined
  const compareBaseFetched = args.targetBranch
    ? await fetchCompareBaseRefWithLocalFallback({
        compareBaseRef,
        fetchCompareBaseRef: async (ref) => {
          await gitExec(
            ['fetch', '--no-tags', remoteName, `+refs/heads/${args.targetBranch}:${ref}`],
            REVIEW_HEAD_FETCH_TIMEOUT_MS
          )
        },
        gitExec,
        logLabel: '[forge:resolveReviewStartPoint]',
        logContext: { provider: args.provider, reviewNumber: args.reviewNumber }
      })
    : false
  return {
    baseBranch: actualSha,
    headSha: actualSha,
    branchNameOverride: sourceBranch,
    ...(isSafeForgePushTargetRemoteUrl(sourceTransportUrl)
      ? {
          pushTarget: {
            remoteName: getDedicatedForgeReviewRemoteName(sourceTransportUrl),
            remoteUrl: sourceTransportUrl,
            branchName: sourceBranch
          }
        }
      : {}),
    ...(compareBaseFetched ? { compareBaseRef } : {})
  }
}
