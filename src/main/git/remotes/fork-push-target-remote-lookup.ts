import { parseGitRemoteFetchUrls } from '../../../shared/git/remotes/git-remote-url-index'
import { resolveConfiguredRemoteBranchName } from '../refs/snapshot/branch-ref-snapshot-data'
import { probeExactRefsViaForEachRef } from '../refs/resolution/exact-ref-probe'
import { sameGitHubRemoteUrl, type GitRemoteExec } from './worktree-push-target-cleanup'
import type { GitPushTarget } from '../../../shared/worktree/types'

async function readRemotesVerbose(execGit: GitRemoteExec, repoPath: string): Promise<string> {
  try {
    return (await execGit(['remote', '-v'], repoPath)).stdout
  } catch {
    return ''
  }
}

/** A conflict can also come from a different remote, a child ref, or a longer remote name. */
export async function findTrackedPushTargetRemoteUrl(
  execGit: GitRemoteExec,
  repoPath: string,
  target: GitPushTarget
): Promise<string | null> {
  const fetchUrls = parseGitRemoteFetchUrls(await readRemotesVerbose(execGit, repoPath))
  const targetUrl = target.remoteUrl ?? fetchUrls.get(target.remoteName)
  if (!targetUrl) {
    return null
  }
  const remotes = new Set(fetchUrls.keys())
  const refs: string[] = []
  for (const [name, url] of fetchUrls) {
    if (!sameGitHubRemoteUrl(url, targetUrl)) {
      continue
    }
    const ref = `refs/remotes/${name}/${target.branchName}`
    if (resolveConfiguredRemoteBranchName(ref, remotes) === target.branchName) {
      refs.push(ref)
    }
  }
  const { presentRefs } = await probeExactRefsViaForEachRef((args) => execGit(args, repoPath), refs)
  return presentRefs.length ? targetUrl : null
}
