import { createHash } from 'node:crypto'
import { parseCnbRepository } from '#shared/cnb/identity/cnb-repository'
import { parseGongfengRemote } from '#shared/gongfeng/gongfeng-remote'
import { isSafeForgePushTargetRemoteUrl } from '#shared/git/remotes/git-push-target-validation'
import { sourceRefsForTarget } from '#shared/git/branches/git-branch-cleanup-fetch'
import { getRemoteFetchRefspecs } from '../refs/fork-remotes/fork-remote-refspec'
import type { GitRemoteExec } from './worktree-push-target-cleanup'

export async function isOrcaCreatedForgeReviewRemote(
  execGit: GitRemoteExec,
  repoPath: string,
  remoteName: string
): Promise<boolean> {
  if (!/^pr-(?:cnb|gongfeng)-[a-f0-9]{12}(?:-[0-9]{1,2})?$/.test(remoteName)) {
    return false
  }
  try {
    const { stdout } = await execGit(
      ['config', '--get', `remote.${remoteName}.orca-created`],
      repoPath
    )
    return stdout.trim() === 'true'
  } catch {
    return false
  }
}

export async function remoteTracksReviewBranch(
  execGit: GitRemoteExec,
  repoPath: string,
  remoteName: string,
  branchName: string
): Promise<boolean> {
  const refspecs = await getRemoteFetchRefspecs(execGit, repoPath, remoteName)
  return sourceRefsForTarget(refspecs, `refs/remotes/${remoteName}/${branchName}`).includes(
    `refs/heads/${branchName}`
  )
}

export function getDedicatedForgeReviewRemoteName(remoteUrl: string): string {
  if (!isSafeForgePushTargetRemoteUrl(remoteUrl)) {
    throw new Error('The review source repository URL is invalid.')
  }
  const cnb = parseCnbRepository(remoteUrl)
  const provider = cnb ? 'cnb' : 'gongfeng'
  const path = cnb?.path ?? parseGongfengRemote(remoteUrl)!
  const canonicalUrl = `https://${cnb ? 'cnb.cool' : 'git.woa.com'}/${path}.git`
  const key = createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 12)
  return `pr-${provider}-${key}`
}
