import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import {
  forgeReviewPublishProvider,
  resolveForgeReviewPublishTarget
} from '../../../../shared/source-control/hosted-review/forge-review-publish-target'
import { splitWorktreeId, worktreeIdsEqual } from '../../../../shared/worktree/id'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { GitPushTarget } from '../../../../shared/worktree/types'
import { gitFastForward, gitPull, gitPush } from '../../../git/remotes/remote'
import { gitPullRebaseFromBase } from '../../../git/remotes/remote-rebase'
import type {
  GitPullResult,
  RebaseFromBaseResult
} from '../../../../shared/git/status/git-status-types'
import { validateGitPushTarget } from '../../../git/remotes/push-target-validation'
import { resolveRegisteredWorktreePath } from '../../../workspaces/authorized-roots/registered-worktree-roots-cache'
import { getLocalGitOptionsForRegisteredWorktree } from '../../../workspaces/execution-host/local-worktree-runtime-options'
import { materializeWorktreePushTargetRemote } from '../../../git/remotes/worktree-push-target-materialization'
import { ipcGitWorktreeTarget } from './ipc-git-worktree-target'
import type { FilesystemHandlerContext } from '../filesystem-handler-context'
import { requireReachableGitRoute } from '../../../providers/execution-host-provider-dispatch'
import { getConnectionExecutionHostId } from '../../../../shared/execution-host/execution-host'

function publishedReviewTargetForPath(
  store: FilesystemHandlerContext['store'],
  worktreePath: string,
  requested: GitPushTarget | undefined,
  requestedWorktreeId: string | undefined
): { pushTarget: GitPushTarget | undefined; verifiedWorktreeId?: string } {
  const pathKey = normalizeRuntimePathForComparison(worktreePath)
  let selected: GitPushTarget | undefined
  let selectedId: string | undefined
  let firstMatchingId: string | undefined
  let conflictingId = false
  for (const [worktreeId, meta] of Object.entries(store.getAllWorktreeMetaForHost('local'))) {
    const registeredPath = splitWorktreeId(worktreeId)?.worktreePath
    if (!registeredPath || normalizeRuntimePathForComparison(registeredPath) !== pathKey) {
      continue
    }
    if (firstMatchingId && !worktreeIdsEqual(firstMatchingId, worktreeId)) {
      conflictingId = true
    }
    firstMatchingId ??= worktreeId
    if (!forgeReviewPublishProvider(meta)) {
      continue
    }
    const target = resolveForgeReviewPublishTarget(meta, requested)
    if (!target) {
      throw new Error('Review source push target is unavailable for this workspace.')
    }
    if (
      selected &&
      (selected.remoteName !== target.remoteName ||
        selected.branchName !== target.branchName ||
        selected.remoteUrl !== target.remoteUrl ||
        Boolean(selected.remoteCreated) !== Boolean(target.remoteCreated))
    ) {
      throw new Error('Review source push targets conflict for this workspace.')
    }
    selected = target
    if (!selectedId || worktreeId === requestedWorktreeId) {
      selectedId = worktreeId
    }
  }
  if (selected && conflictingId) {
    throw new Error('Multiple repository registrations claim this review workspace path.')
  }
  return {
    pushTarget: selected ?? requested,
    ...(selectedId ? { verifiedWorktreeId: selectedId } : {})
  }
}

export function registerGitRemoteBranchMutationHandlers(
  context: FilesystemHandlerContext,
  ipc: IpcHandleRegistrar
): void {
  const { store } = context

  ipc.handle(
    'git:push',
    async (
      _event,
      args: {
        worktreePath: string
        worktreeId?: string
        publish?: boolean
        forceWithLease?: boolean
        connectionId?: string
        pushTarget?: GitPushTarget
      }
    ): Promise<void> => {
      // Require literal true so malformed values such as string false cannot enable --set-upstream.
      const publish = args.publish === true
      requireReachableGitRoute(getConnectionExecutionHostId(args.connectionId))
      const worktreePath = await resolveRegisteredWorktreePath(args.worktreePath, store)
      const gitOptions = getLocalGitOptionsForRegisteredWorktree(
        store,
        args.worktreePath,
        worktreePath
      )
      const reviewTarget = publishedReviewTargetForPath(
        store,
        worktreePath,
        args.pushTarget,
        args.worktreeId
      )
      const materializedPushTarget = reviewTarget.pushTarget
        ? await materializeWorktreePushTargetRemote(
            worktreePath,
            reviewTarget.pushTarget,
            store,
            undefined,
            gitOptions,
            ipcGitWorktreeTarget({
              worktreeId: reviewTarget.verifiedWorktreeId ?? args.worktreeId,
              connectionId: args.connectionId
            })
          )
        : undefined
      if (materializedPushTarget) {
        await validateGitPushTarget(worktreePath, materializedPushTarget, {
          ...gitOptions,
          admissionTier: 'interactive'
        })
      }
      await gitPush(worktreePath, publish, materializedPushTarget, {
        forceWithLease: args.forceWithLease === true,
        ...gitOptions,
        admissionTier: 'interactive'
      })
    }
  )

  ipc.handle(
    'git:pull',
    async (
      _event,
      args: {
        worktreePath: string
        worktreeId?: string
        connectionId?: string
        pushTarget?: GitPushTarget
        afterFetch?: boolean
      }
    ): Promise<GitPullResult> => {
      requireReachableGitRoute(getConnectionExecutionHostId(args.connectionId))
      const worktreePath = await resolveRegisteredWorktreePath(args.worktreePath, store)
      const gitOptions = getLocalGitOptionsForRegisteredWorktree(
        store,
        args.worktreePath,
        worktreePath
      )
      const reviewTarget = publishedReviewTargetForPath(
        store,
        worktreePath,
        args.pushTarget,
        args.worktreeId
      )
      const materializedPushTarget = reviewTarget.pushTarget
        ? await materializeWorktreePushTargetRemote(
            worktreePath,
            reviewTarget.pushTarget,
            store,
            undefined,
            gitOptions,
            ipcGitWorktreeTarget({
              worktreeId: reviewTarget.verifiedWorktreeId ?? args.worktreeId,
              connectionId: args.connectionId
            })
          )
        : undefined
      if (materializedPushTarget) {
        await validateGitPushTarget(worktreePath, materializedPushTarget, {
          ...gitOptions,
          admissionTier: 'interactive'
        })
      }
      return gitPull(
        worktreePath,
        materializedPushTarget,
        {
          ...gitOptions,
          admissionTier: 'interactive'
        },
        args.afterFetch
      )
    }
  )

  ipc.handle(
    'git:fastForward',
    async (
      _event,
      args: {
        worktreePath: string
        worktreeId?: string
        connectionId?: string
        pushTarget?: GitPushTarget
      }
    ): Promise<GitPullResult> => {
      requireReachableGitRoute(getConnectionExecutionHostId(args.connectionId))
      const worktreePath = await resolveRegisteredWorktreePath(args.worktreePath, store)
      const gitOptions = getLocalGitOptionsForRegisteredWorktree(
        store,
        args.worktreePath,
        worktreePath
      )
      const materializedPushTarget = args.pushTarget
        ? await materializeWorktreePushTargetRemote(
            worktreePath,
            args.pushTarget,
            store,
            undefined,
            gitOptions,
            ipcGitWorktreeTarget(args)
          )
        : undefined
      if (materializedPushTarget) {
        await validateGitPushTarget(worktreePath, materializedPushTarget, {
          ...gitOptions,
          admissionTier: 'interactive'
        })
      }
      return gitFastForward(worktreePath, materializedPushTarget, {
        ...gitOptions,
        admissionTier: 'interactive'
      })
    }
  )

  ipc.handle(
    'git:rebaseFromBase',
    async (
      _event,
      args: { worktreePath: string; baseRef: string; connectionId?: string }
    ): Promise<RebaseFromBaseResult> => {
      requireReachableGitRoute(getConnectionExecutionHostId(args.connectionId))
      const worktreePath = await resolveRegisteredWorktreePath(args.worktreePath, store)
      const gitOptions = getLocalGitOptionsForRegisteredWorktree(
        store,
        args.worktreePath,
        worktreePath
      )
      return gitPullRebaseFromBase(worktreePath, args.baseRef, {
        ...gitOptions,
        admissionTier: 'interactive'
      })
    }
  )
}
