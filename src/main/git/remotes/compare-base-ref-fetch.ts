import { isMissingRemoteRefGitError } from '../../../shared/git/refs/git-missing-remote-ref'
import { isTransientReviewHeadFetchError } from './fetch-error-classification'
import { isSafeGitRefName } from '../../../shared/git/status/git-status-upstream-ref'
import { REVIEW_HEAD_FETCH_TIMEOUT_MS } from '../../../shared/worktree/hosted-review/review-head-tracking-ref'
import { errorMessage } from '../../../shared/errors/error-message'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import { fetchDespiteSubmoduleFailure } from '../../../shared/git/fetch/git-fetch-submodule-failure'

type CompareBaseGitExec = (args: string[]) => Promise<{ stdout: string }>

export async function localCompareBase(
  gitExec: CompareBaseGitExec,
  remote: string,
  branch: string
): Promise<string | undefined> {
  const ref = `refs/remotes/${remote}/${branch}`
  if (!branch || !isSafeGitRefName(ref)) {
    return undefined
  }
  try {
    const { stdout } = await gitExec(['rev-parse', '--verify', `${ref}^{commit}`])
    return stdout.trim() ? ref : undefined
  } catch {
    return undefined
  }
}

export async function fetchReviewHead(options: {
  remote: string
  headRefspec: string
  targetBranch: string
  gitOptions: { cwd: string; wslDistro?: string }
  noTags?: boolean
}): Promise<string | undefined> {
  const { remote, headRefspec, targetBranch, gitOptions } = options
  const fetch = (...refs: string[]) =>
    fetchDespiteSubmoduleFailure(
      ['fetch', ...(options.noTags ? ['--no-tags'] : []), remote, ...refs],
      (args) => gitExecFileAsync(args, { ...gitOptions, timeout: REVIEW_HEAD_FETCH_TIMEOUT_MS })
    )
  const source = `refs/heads/${targetBranch}`
  const destination = `refs/remotes/${remote}/${targetBranch}`
  if (!targetBranch || !isSafeGitRefName(source) || !isSafeGitRefName(destination)) {
    await fetch(headRefspec)
    return undefined
  }
  const targetRefspec = `+${source}:${destination}`
  if (headRefspec === targetRefspec) {
    await fetch(headRefspec)
    return destination
  }
  try {
    await fetch(headRefspec, targetRefspec)
    return destination
  } catch (error) {
    // A bad target object can abort both updates without naming the optional ref.
    const message = errorMessage(error)
    const missingHead =
      isMissingRemoteRefGitError(error) &&
      message
        .split(/\r?\n/)
        .some((line) => line.trimEnd().endsWith(headRefspec.slice(1, headRefspec.indexOf(':'))))
    if (
      missingHead ||
      isTransientReviewHeadFetchError(error) ||
      /authentication failed|permission denied|could not read (username|password)|host key verification failed|returned error: 40[13]/i.test(
        message
      )
    ) {
      throw error
    }
    await fetch(headRefspec)
    const localRef = await localCompareBase(
      (args) => gitExecFileAsync(args, gitOptions),
      remote,
      targetBranch
    )
    console.warn('[review] fetched head without optional comparison base', {
      remote,
      targetBranch,
      localBaseResolved: Boolean(localRef)
    })
    return localRef
  }
}

/** Keep a locally resolvable base after fetch failure; dropping it can make fork reviews diff against themselves. */
export async function fetchCompareBaseRefWithLocalFallback(options: {
  compareBaseRef: string | undefined
  fetchCompareBaseRef: (compareBaseRef: string) => Promise<void>
  gitExec: CompareBaseGitExec
  logLabel: string
  logContext: Record<string, unknown>
}): Promise<boolean> {
  if (!options.compareBaseRef) {
    return false
  }
  try {
    await options.fetchCompareBaseRef(options.compareBaseRef)
    return true
  } catch (error) {
    const localBaseResolved = await compareBaseRefResolvesLocally(
      options.gitExec,
      options.compareBaseRef
    )
    console.warn(`${options.logLabel} optional compare-base fetch failed`, {
      ...options.logContext,
      localBaseResolved,
      error: error instanceof Error ? error.message.split('\n')[0] : String(error)
    })
    return localBaseResolved
  }
}

async function compareBaseRefResolvesLocally(
  gitExec: CompareBaseGitExec,
  compareBaseRef: string
): Promise<boolean> {
  try {
    const { stdout } = await gitExec(['rev-parse', '--verify', `${compareBaseRef}^{commit}`])
    return stdout.trim().length > 0
  } catch {
    return false
  }
}
