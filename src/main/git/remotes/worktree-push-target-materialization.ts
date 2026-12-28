import { fetchDespiteSubmoduleFailure } from '#shared/git/fetch/git-fetch-submodule-failure'
import { isSafeForgePushTargetRemoteUrl } from '#shared/git/remotes/git-push-target-validation'
import type { GitPushTarget } from '#shared/worktree/types'
import { isGitHubHostAuthenticated } from '../../github/repositories/github-enterprise-repository'
import { validateGitPushTarget } from './push-target-validation'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import { getRepoIdFromWorktreeId } from '#shared/worktree/id'
import { getRepoExecutionHostId, type ExecutionHostId } from '#shared/execution-host/execution-host'
import {
  sameGitHubRemoteUrl,
  type GitRemoteExec,
  type WorktreePushTargetStore
} from './worktree-push-target-cleanup'
import {
  isOrcaCreatedForgeReviewRemote,
  prepareWorktreePushTargetWithExec,
  remoteAlreadyMatchesUrl,
  remoteTracksReviewBranch,
  restoreUpstreamAfterMaterialize
} from './worktree-push-target-setup'
import {
  buildNarrowForkFetchRefspec,
  ensureRemoteTracksBranchNarrowly,
  forkRemoteTrackingRefExists
} from '../refs/fork-remotes/fork-remote-refspec'
import { migrateForkRemoteRefspecs } from './worktree-push-target-refspec-migration'
import { isWslMoveWorktreeBlocked } from '../../persistence/moving-wsl-projects/orchestration/wsl-move-background-backoff'
import type { HostWorktreeTarget } from '#shared/worktree/host-qualified-identity'
import { readAllWorktreeMetaForHost } from '../../persistence/host-qualified-worktree-meta'

// Bound network fetches so Windows credential-manager GUI hangs cannot wedge a push target (STA-1292).
const DEFERRED_PUSH_TARGET_FETCH_TIMEOUT_MS = 60_000
// Coalesce spawn/sync materialization so competing remote adds cannot strand duplicates.
const worktreePushTargetMaterializeInflight = new Map<string, Promise<GitPushTarget>>()

function worktreePushTargetMaterializeKey(repoPath: string, remoteName: string): string {
  return `${repoPath}::${remoteName}`
}

export async function prepareWorktreePushTarget(
  repoPath: string,
  target: GitPushTarget,
  store?: WorktreePushTargetStore | null,
  repoId?: string,
  gitOptions: { wslDistro?: string } = {},
  // Ownership evidence comes only from the host this git runs on.
  hostId?: ExecutionHostId
): Promise<GitPushTarget> {
  await validateGitPushTarget(repoPath, target, gitOptions)
  const prepared = await prepareWorktreePushTargetWithExec(
    // Bound only network fetch; local remote/config probes retain normal untimed behavior.
    (args, cwd) =>
      gitExecFileAsync(args, {
        cwd,
        ...gitOptions,
        ...(args[0] === 'fetch' ? { timeout: DEFERRED_PUSH_TARGET_FETCH_TIMEOUT_MS } : {})
      }),
    repoPath,
    target,
    (existingRemote) =>
      store
        ? isPushTargetRemoteCreatedByKnownWorktree(
            store,
            { ...target, remoteName: existingRemote },
            repoId,
            hostId
          )
        : false,
    (host) => isGitHubHostAuthenticated(host, repoPath, null, gitOptions)
  )
  // Narrow legacy fork remotes opportunistically without adding migration latency to creation.
  if (store && repoId && !isSafeForgePushTargetRemoteUrl(target.remoteUrl ?? '')) {
    void migrateForkRemoteRefspecs(repoPath, repoId, store, gitOptions)
  }
  return prepared
}

export async function materializeWorktreePushTargetRemote(
  repoPath: string,
  target: GitPushTarget,
  store?: WorktreePushTargetStore | null,
  repoId?: string,
  gitOptions: { wslDistro?: string } = {},
  worktree?: HostWorktreeTarget
): Promise<GitPushTarget> {
  if (!target.remoteUrl || target.remoteCreated) {
    return target
  }
  const execGit: GitRemoteExec = (args, cwd) => gitExecFileAsync(args, { cwd, ...gitOptions })
  const forgeTarget = isSafeForgePushTargetRemoteUrl(target.remoteUrl)
  const matchesRemote = await remoteAlreadyMatchesUrl(
    execGit,
    repoPath,
    target.remoteName,
    target.remoteUrl
  )
  const canAdopt =
    matchesRemote &&
    (!forgeTarget ||
      (await isOrcaCreatedForgeReviewRemote(execGit, repoPath, target.remoteName)) ||
      (await remoteTracksReviewBranch(execGit, repoPath, target.remoteName, target.branchName)))
  if (canAdopt) {
    return runForkRemoteAdoption(repoPath, target, () =>
      adoptExistingForkRemoteForBranch(
        execGit,
        repoPath,
        target,
        gitOptions,
        store,
        repoId,
        worktree
      )
    )
  }
  const key = worktreePushTargetMaterializeKey(repoPath, target.remoteName)
  const existing = worktreePushTargetMaterializeInflight.get(key)
  if (existing) {
    // Join the remote mint, then adopt this caller's branch; failed mints roll back, so propagate rather than writing ghost config.
    const prepared = await existing
    const adoptedTarget = { ...target, remoteName: prepared.remoteName }
    if (
      !(await remoteAlreadyMatchesUrl(
        execGit,
        repoPath,
        adoptedTarget.remoteName,
        target.remoteUrl
      ))
    ) {
      throw new Error('The review push remote changed while preparing the worktree.')
    }
    return runForkRemoteAdoption(repoPath, adoptedTarget, () =>
      adoptExistingForkRemoteForBranch(
        execGit,
        repoPath,
        adoptedTarget,
        gitOptions,
        store,
        repoId,
        worktree,
        target
      )
    )
  }
  const promise = prepareWorktreePushTarget(
    repoPath,
    target,
    store,
    repoId,
    gitOptions,
    worktree?.hostId
  )
    .then((prepared) => restoreUpstreamAfterMaterialize(execGit, repoPath, prepared))
    .then((prepared) => {
      persistMaterializedPushTarget(store, worktree, target, prepared)
      return prepared
    })
    .finally(() => {
      if (worktreePushTargetMaterializeInflight.get(key) === promise) {
        worktreePushTargetMaterializeInflight.delete(key)
      }
    })
  worktreePushTargetMaterializeInflight.set(key, promise)
  return promise
}

// Remote reuse still needs this branch's refspec, tracking ref and upstream, including after the initial materialization.
async function adoptExistingForkRemoteForBranch(
  execGit: GitRemoteExec,
  repoPath: string,
  target: GitPushTarget,
  gitOptions: { wslDistro?: string },
  store: WorktreePushTargetStore | null | undefined,
  repoId: string | undefined,
  worktree: HostWorktreeTarget | undefined,
  initialTarget: GitPushTarget = target
): Promise<GitPushTarget> {
  const forgeTarget = isSafeForgePushTargetRemoteUrl(target.remoteUrl ?? '')
  const ownedForgeRemote =
    forgeTarget && (await isOrcaCreatedForgeReviewRemote(execGit, repoPath, target.remoteName))
  if (!forgeTarget || ownedForgeRemote) {
    await ensureRemoteTracksBranchNarrowly(execGit, repoPath, target.remoteName, target.branchName)
  }
  // Config widening imports no refs; fetch missing tracking refs before upstream assignment while repeat calls stay local.
  if (
    !(await forkRemoteTrackingRefExists(execGit, repoPath, target.remoteName, target.branchName))
  ) {
    // Bound this network fetch like the full-mint path.
    await fetchDespiteSubmoduleFailure(
      [
        'fetch',
        '--no-tags',
        target.remoteName,
        buildNarrowForkFetchRefspec(target.remoteName, target.branchName)
      ],
      (args) =>
        gitExecFileAsync(args, {
          cwd: repoPath,
          ...gitOptions,
          timeout: DEFERRED_PUSH_TARGET_FETCH_TIMEOUT_MS
        })
    )
  }
  const restored = await restoreUpstreamAfterMaterialize(execGit, repoPath, target)
  // Persist inherited Orca ownership for orphan cleanup; derive repo ID because IPC and runtime callers supply different context.
  const ownerRepoId = repoId ?? (worktree ? getRepoIdFromWorktreeId(worktree.id) : undefined)
  const owned = forgeTarget
    ? ownedForgeRemote
    : store !== undefined &&
      ownerRepoId !== undefined &&
      // SAFETY: Legacy null keeps this branch's original failure rather than introducing a fallback.
      isPushTargetRemoteCreatedByKnownWorktree(store!, restored, ownerRepoId, worktree?.hostId)
  const adopted = owned ? { ...restored, remoteCreated: true } : restored
  persistMaterializedPushTarget(store, worktree, initialTarget, adopted)
  return adopted
}

// Serialize per-remote adoption: concurrent git config writes can fail locks or duplicate refspecs.
const forkRemoteAdoptionQueue = new Map<string, Promise<unknown>>()

function runForkRemoteAdoption<T>(
  repoPath: string,
  target: GitPushTarget,
  run: () => Promise<T>
): Promise<T> {
  const key = worktreePushTargetMaterializeKey(repoPath, target.remoteName)
  const previous = forkRemoteAdoptionQueue.get(key)
  const next = previous ? previous.then(run, run) : run()
  const settled = next.then(
    () => undefined,
    () => undefined
  )
  forkRemoteAdoptionQueue.set(key, settled)
  void settled.finally(() => {
    if (forkRemoteAdoptionQueue.get(key) === settled) {
      forkRemoteAdoptionQueue.delete(key)
    }
  })
  return next
}

// Deferred creation bypasses create-time metadata writes; persist ownership for orphan cleanup and older SSH hosts.
function persistMaterializedPushTarget(
  store: WorktreePushTargetStore | null | undefined,
  worktree: HostWorktreeTarget | undefined,
  initialTarget: GitPushTarget,
  target: GitPushTarget
): void {
  const forgeNameChanged =
    target.remoteUrl !== undefined &&
    isSafeForgePushTargetRemoteUrl(target.remoteUrl) &&
    target.remoteName !== initialTarget.remoteName
  if ((!target.remoteCreated && !forgeNameChanged) || !worktree || !store?.setWorktreeMeta) {
    return
  }
  const current = readAllWorktreeMetaForHost(store, worktree.hostId)[worktree.id]?.pushTarget
  if (
    !current ||
    current.remoteName !== initialTarget.remoteName ||
    current.remoteUrl !== initialTarget.remoteUrl ||
    current.branchName !== initialTarget.branchName
  ) {
    return
  }
  const repoId = getRepoIdFromWorktreeId(worktree.id)
  const repos = store.getRepos?.()
  // A copy whose repo this host no longer has gets no new row.
  if (
    repos &&
    !repos.some((repo) => repo.id === repoId && getRepoExecutionHostId(repo) === worktree.hostId)
  ) {
    return
  }
  // Bookkeeping incidental to the push: a project a WSL move is taking skips it, not the push.
  if (isWslMoveWorktreeBlocked(worktree.id, worktree.hostId)) {
    return
  }
  store.setWorktreeMeta(worktree, { pushTarget: target })
}

function isPushTargetRemoteCreatedByKnownWorktree(
  store: WorktreePushTargetStore,
  target: GitPushTarget,
  repoId?: string,
  // A same-id twin's remote on another host proves nothing about this host's remote.
  hostId?: ExecutionHostId
): boolean {
  const rows = hostId ? readAllWorktreeMetaForHost(store, hostId) : store.getAllWorktreeMeta()
  return Object.entries(rows).some(([worktreeId, meta]) => {
    if (repoId && getRepoIdFromWorktreeId(worktreeId) !== repoId) {
      return false
    }
    const created = meta.pushTarget
    // A URL match alone could claim a remote the user added for the same fork.
    return Boolean(
      created?.remoteCreated &&
      created.remoteName === target.remoteName &&
      created.remoteUrl &&
      target.remoteUrl &&
      sameGitHubRemoteUrl(created.remoteUrl, target.remoteUrl)
    )
  })
}
