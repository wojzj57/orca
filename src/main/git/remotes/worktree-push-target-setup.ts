export { findTrackedPushTargetRemoteUrl } from './fork-push-target-remote-lookup'
export {
  getDedicatedForgeReviewRemoteName,
  isOrcaCreatedForgeReviewRemote,
  remoteTracksReviewBranch
} from './worktree-push-target-forge-review'
import { fetchDespiteSubmoduleFailure } from '#shared/git/fetch/git-fetch-submodule-failure'
import type { GitPushTarget } from '#shared/worktree/types'
import {
  findGitRemoteNameByFetchUrl,
  parseGitRemoteFetchUrls,
  parseGitRemoteVerboseLine
} from '#shared/git/remotes/git-remote-url-index'
import { isSafeForgePushTargetRemoteUrl } from '#shared/git/remotes/git-push-target-validation'
import { iterateProcessOutputLines } from '#shared/process-observation/process-output-field-scanner'
import { getGitCurrentBranchName } from '#shared/git/refs/git-current-branch'
import { probeExactRefs } from '../refs/resolution/exact-ref-probe'
import { parseGitHubRemoteIdentity } from '../../github/repositories/github-remote-identity-parsing'
import {
  remoteHasOrcaProvenance,
  sameGitHubRemoteUrl,
  sameHostedReviewRemoteUrl,
  type GitRemoteExec
} from './worktree-push-target-cleanup'
import {
  getDedicatedForgeReviewRemoteName,
  isOrcaCreatedForgeReviewRemote,
  remoteTracksReviewBranch
} from './worktree-push-target-forge-review'
import {
  buildNarrowForkFetchRefspec,
  ensureRemoteAlsoTracksBranch,
  ensureRemoteTracksBranchNarrowly,
  forkFetchExcludesBranch
} from '../refs/fork-remotes/fork-remote-refspec'

// One remote -v avoids a subprocess per configured remote (#17914).
async function readRemotesVerbose(execGit: GitRemoteExec, repoPath: string): Promise<string> {
  try {
    return (await execGit(['remote', '-v'], repoPath)).stdout
  } catch {
    return ''
  }
}

async function expectedEffectiveUrl(
  execGit: GitRemoteExec,
  repoPath: string,
  remoteUrl: string
): Promise<string> {
  return (await execGit(['ls-remote', '--get-url', remoteUrl], repoPath)).stdout.trim()
}

function matchingRemoteNames(stdout: string, expectedUrl: string): string[] {
  const remotes = new Map<string, { fetch: string[]; push: string[] }>()
  for (const line of iterateProcessOutputLines(stdout)) {
    const entry = parseGitRemoteVerboseLine(line)
    if (!entry) {
      continue
    }
    const urls = remotes.get(entry.name) ?? { fetch: [], push: [] }
    urls[entry.direction].push(entry.url)
    remotes.set(entry.name, urls)
  }
  return [...remotes]
    .filter(
      ([, urls]) =>
        urls.fetch.length > 0 &&
        urls.push.length === 1 &&
        [...urls.fetch, ...urls.push].every((url) => sameHostedReviewRemoteUrl(url, expectedUrl))
    )
    .map(([name]) => name)
}

// Inspect effective fetch and push URLs together so a reused remote cannot publish elsewhere.
export async function findRemoteForUrl(
  execGit: GitRemoteExec,
  repoPath: string,
  remoteUrl: string
): Promise<string | null> {
  try {
    if (!isSafeForgePushTargetRemoteUrl(remoteUrl)) {
      const { stdout } = await execGit(['remote', '-v'], repoPath)
      return findGitRemoteNameByFetchUrl(stdout, (candidateUrl) =>
        sameGitHubRemoteUrl(candidateUrl, remoteUrl)
      )
    }
    const expectedUrl = await expectedEffectiveUrl(execGit, repoPath, remoteUrl)
    const { stdout } = await execGit(['remote', '-v'], repoPath)
    return matchingRemoteNames(stdout, expectedUrl)[0] ?? null
  } catch {
    return null
  }
}

// Persisted push targets cross IPC; only github.com, a host this repo already uses, or a gh-authenticated host may gain a new remote.
async function isKnownPushTargetHost(
  remotesVerbose: string,
  remoteUrl: string,
  isAuthenticatedGitHubHost: (host: string) => Promise<boolean>
): Promise<boolean> {
  const host = parseGitHubRemoteIdentity(remoteUrl)?.host
  if (!host) {
    return false
  }
  if (host === 'github.com') {
    return true
  }
  for (const url of parseGitRemoteFetchUrls(remotesVerbose).values()) {
    const knownHost = parseGitHubRemoteIdentity(url)?.host
    // Enterprise SSH-over-443 remotes use ssh.<host> while the API reports <host>.
    if (knownHost === host || knownHost === `ssh.${host}`) {
      return true
    }
  }
  // SSH Host aliases hide the API host from remote URLs; the PR lookup already required gh auth for it.
  return isAuthenticatedGitHubHost(host)
}

// Named-remote probes keep repeated materialization independent of remote-table size.
export async function remoteAlreadyMatchesUrl(
  execGit: GitRemoteExec,
  repoPath: string,
  remoteName: string,
  remoteUrl: string
): Promise<boolean> {
  try {
    if (!isSafeForgePushTargetRemoteUrl(remoteUrl)) {
      const { stdout } = await execGit(['remote', 'get-url', remoteName], repoPath)
      return sameGitHubRemoteUrl(stdout.trim(), remoteUrl)
    }
    const expectedUrl = await expectedEffectiveUrl(execGit, repoPath, remoteUrl)
    const [fetch, push] = await Promise.all([
      execGit(['remote', 'get-url', '--all', remoteName], repoPath),
      execGit(['remote', 'get-url', '--push', '--all', remoteName], repoPath)
    ])
    const fetchUrls = [...iterateProcessOutputLines(fetch.stdout)].filter(Boolean)
    const pushUrls = [...iterateProcessOutputLines(push.stdout)].filter(Boolean)
    return (
      fetchUrls.length > 0 &&
      pushUrls.length === 1 &&
      [...fetchUrls, ...pushUrls].every((url) => sameHostedReviewRemoteUrl(url, expectedUrl))
    )
  } catch {
    return false
  }
}

// Deferred materialization still needs upstream; resolve local HEAD because collision-renamed branches differ from the PR head.
export async function resolveCheckedOutBranchName(
  execGit: GitRemoteExec,
  repoPath: string
): Promise<string | null> {
  return getGitCurrentBranchName((args) => execGit(args, repoPath))
}

export async function ensureUniqueRemoteName(
  execGit: GitRemoteExec,
  repoPath: string,
  preferred: string
): Promise<string> {
  const { stdout } = await execGit(['remote'], repoPath)
  const existing = new Set(
    stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  )
  if (!existing.has(preferred)) {
    return preferred
  }
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const candidate = `${preferred}-${suffix}`
    if (!existing.has(candidate)) {
      return candidate
    }
  }
  throw new Error(`Could not find an available remote name for ${preferred}.`)
}

// Only Orca-owned remotes may drop existing fetch rules or change tag handling.
export async function trackReusedForkBranch(
  execGit: GitRemoteExec,
  repoPath: string,
  remoteName: string,
  branchName: string,
  createdByKnownWorktree = false
): Promise<void> {
  const track =
    createdByKnownWorktree || (await remoteHasOrcaProvenance(execGit, repoPath, remoteName))
      ? ensureRemoteTracksBranchNarrowly
      : ensureRemoteAlsoTracksBranch
  await track(execGit, repoPath, remoteName, branchName)
}

export async function prepareWorktreePushTargetWithExec(
  execGit: GitRemoteExec,
  repoPath: string,
  target: GitPushTarget,
  isRemoteCreatedByKnownWorktree: (existingRemote: string) => boolean,
  isAuthenticatedGitHubHost: (host: string) => Promise<boolean>
): Promise<GitPushTarget> {
  const { remoteCreated: _ignoredRemoteCreated, ...sanitizedTarget } = target
  let remoteName = target.remoteName
  let remoteCreated = false
  // Inherited ownership is not proof this call created the remote; only new additions may roll back.
  let remoteAddedHere = false
  if (target.remoteUrl) {
    const { remoteUrl } = target
    const remotesVerbose = await readRemotesVerbose(execGit, repoPath)
    const forgeTarget = isSafeForgePushTargetRemoteUrl(remoteUrl)
    const existingRemote = await findRemoteForUrl(execGit, repoPath, remoteUrl)
    const ownedForgeRemote =
      forgeTarget &&
      existingRemote !== null &&
      (await isOrcaCreatedForgeReviewRemote(execGit, repoPath, existingRemote))
    const reusableUserRemote =
      existingRemote !== null &&
      (!forgeTarget ||
        ownedForgeRemote ||
        (await remoteTracksReviewBranch(execGit, repoPath, existingRemote, target.branchName)))
    if (existingRemote && reusableUserRemote) {
      remoteName = existingRemote
      // Reused Orca remotes retain ownership so removing the final worktree can reclaim them.
      remoteCreated = forgeTarget
        ? ownedForgeRemote
        : isRemoteCreatedByKnownWorktree(existingRemote)
      // Only Orca-owned remotes may be narrowed; a user-owned forge remote keeps its own fetch rules.
      if (!forgeTarget) {
        // The migration sweep may drop a wide rule before this branch is stored, so narrow owned remotes now.
        await trackReusedForkBranch(execGit, repoPath, remoteName, target.branchName, remoteCreated)
      } else if (ownedForgeRemote) {
        await ensureRemoteTracksBranchNarrowly(execGit, repoPath, remoteName, target.branchName)
      }
    } else {
      if (
        !forgeTarget &&
        !(await isKnownPushTargetHost(remotesVerbose, remoteUrl, isAuthenticatedGitHubHost))
      ) {
        throw new Error('Invalid PR push target remote URL.')
      }
      const preferredName =
        forgeTarget && existingRemote && !reusableUserRemote
          ? getDedicatedForgeReviewRemoteName(target.remoteUrl)
          : target.remoteName
      remoteName = await ensureUniqueRemoteName(execGit, repoPath, preferredName)
      // Restrict branches and tags at creation so even transient config cannot import the whole fork.
      await execGit(
        ['remote', 'add', '-t', target.branchName, '--no-tags', remoteName, target.remoteUrl],
        repoPath
      )
      remoteAddedHere = true
      try {
        if (
          forgeTarget &&
          !(await remoteAlreadyMatchesUrl(execGit, repoPath, remoteName, target.remoteUrl))
        ) {
          throw new Error('The review push remote resolves to another repository.')
        }
        // Rewrite -t's literal refspec to the trailing-* form that tolerates deleted branches.
        await ensureRemoteTracksBranchNarrowly(execGit, repoPath, remoteName, target.branchName)
        // Git config provenance survives store purge and is removed with the remote.
        await execGit(['config', `remote.${remoteName}.orca-created`, 'true'], repoPath)
      } catch (error) {
        // Failed provenance setup must roll back or cleanup cannot reclaim the half-configured remote.
        await execGit(['remote', 'remove', remoteName], repoPath).catch(() => {})
        throw error
      }
      remoteCreated = true
    }
  }

  try {
    await fetchDespiteSubmoduleFailure(
      [
        'fetch',
        '--no-tags',
        '--end-of-options',
        remoteName,
        buildNarrowForkFetchRefspec(remoteName, target.branchName)
      ],
      (args) => execGit(args, repoPath)
    )
  } catch (error) {
    // Failed creation has no future removal event; roll back only this call's remote, preserving reused siblings.
    if (remoteAddedHere) {
      await execGit(['remote', 'remove', remoteName], repoPath).catch(() => {})
    }
    throw error
  }
  return {
    ...sanitizedTarget,
    remoteName,
    ...(remoteCreated ? { remoteCreated: true } : {})
  }
}

// Every materialization path, including reuse, needs this local branch's upstream; PR head and local HEAD can differ.
export async function restoreUpstreamAfterMaterialize(
  execGit: GitRemoteExec,
  worktreePath: string,
  target: GitPushTarget
): Promise<GitPushTarget> {
  if (!target.remoteUrl) {
    return target
  }
  const checkedOutBranch = await resolveCheckedOutBranchName(execGit, worktreePath)
  if (!checkedOutBranch) {
    return target
  }
  return configureCreatedWorktreePushTargetWithExec(execGit, worktreePath, checkedOutBranch, target)
}

export async function configureCreatedWorktreePushTargetWithExec(
  execGit: GitRemoteExec,
  worktreePath: string,
  branchName: string,
  target: GitPushTarget
): Promise<GitPushTarget> {
  try {
    await execGit(
      ['branch', `--set-upstream-to=${target.remoteName}/${target.branchName}`, '--', branchName],
      worktreePath
    )
  } catch (error) {
    if (target.remoteUrl) {
      // Git refuses an upstream the user's own '^' refspec excludes; fetch and push already name the branch.
      if (
        await forkFetchExcludesBranch(execGit, worktreePath, target.remoteName, target.branchName)
      ) {
        return target
      }
      throw error
    }
    // A pull head can exist without a local tracking ref; push and pull use the explicit target.
    const ref = `refs/remotes/${target.remoteName}/${target.branchName}`
    const { absentRefs } = await probeExactRefs((args) => execGit(args, worktreePath), [ref])
    if (absentRefs.length === 0) {
      throw error
    }
  }
  return target
}
