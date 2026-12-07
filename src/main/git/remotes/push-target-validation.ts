import type { GitPushTarget } from '../../../shared/worktree/types'
import {
  assertValidGitPushTarget,
  isSafeForgePushTargetRemoteUrl
} from '../../../shared/git/remotes/git-push-target-validation'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import type { GitExecOptions as GitCommandExecOptions } from '../command-runner/git-exec-options'
import { remoteAlreadyMatchesUrl } from './worktree-push-target-setup'

type GitExecOptions = Pick<GitCommandExecOptions, 'wslDistro' | 'admissionTier'>

export async function validateGitPushTarget(
  repoPath: string,
  target: unknown,
  options: GitExecOptions = {}
): Promise<GitPushTarget> {
  assertValidGitPushTarget(target)
  await gitExecFileAsync(['check-ref-format', '--branch', target.branchName], {
    cwd: repoPath,
    ...options
  })
  return target
}

export async function verifyGitPushTargetRemote(
  repoPath: string,
  target: GitPushTarget,
  options: GitExecOptions = {}
): Promise<void> {
  if (!target.remoteUrl || !isSafeForgePushTargetRemoteUrl(target.remoteUrl)) {
    return
  }
  const matches = await remoteAlreadyMatchesUrl(
    (args, cwd) => gitExecFileAsync(args, { cwd, ...options }),
    repoPath,
    target.remoteName,
    target.remoteUrl
  )
  if (!matches) {
    throw new Error('The review push remote no longer points to its source repository.')
  }
}
