import type { GitPushTarget } from '../../../shared/worktree/types'
import {
  assertValidGitPushTarget,
  isSafeForgePushTargetRemoteUrl
} from '../../../shared/git/remotes/git-push-target-validation'
import { formatRejectedPushTargetMessage } from '#shared/git/remotes/git-push-target-resolution'
import { getGitCurrentBranchName } from '#shared/git/refs/git-current-branch'
import { readOwnedFormerBranchTip } from '../source-control/upstream/former-branch-name'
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
  const runGit = (args: string[]): Promise<{ stdout: string }> =>
    gitExecFileAsync(args, { cwd: repoPath, ...options })
  await runGit(['check-ref-format', '--branch', target.branchName])
  if (target.formerBranchTip) {
    // The status behind this target can be stale: the old name may now be another branch.
    const branch = (await getGitCurrentBranchName(runGit)) ?? 'HEAD'
    if (!(await readOwnedFormerBranchTip(runGit, branch, target))) {
      const { remoteName, branchName } = target
      throw new Error(`fatal: ${formatRejectedPushTargetMessage(branch, remoteName, branchName)}`)
    }
  }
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
