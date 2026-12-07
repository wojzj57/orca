import type { GitHubPrStartPoint, GitPushTarget } from '../../../../shared/worktree/types'
import type { RuntimeGitHubWorktreeBaseArgs } from '../../integrations/github/runtime-github-worktree-base'
import type { RuntimeGitLabWorktreeBaseArgs } from '../../integrations/gitlab/runtime-gitlab-worktree-base'
import type {
  ForgeReviewBaseArgs,
  ForgeReviewBaseResult
} from '../../../../shared/work-items/forge-review-start-point'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { requireRepoLocalGitRoute } from '../../../workspaces/execution-host/repo-execution-host'
import { getLocalProjectGitExecOptions } from '../../../workspaces/execution-host/project-runtime-git-options'
import { resolvePrStartPointUnlessWslStopped } from '../../../github/pull-requests/start-points/pr-start-point-wsl-gate'
import { isRepoOnCatalogHost } from '../../../../shared/execution-host/execution-host'
import { RuntimeRemoteFetchOperations } from '../../repositories/runtime-remote-fetch-operations'

export abstract class RuntimeWorktreeReviewBase extends RuntimeRemoteFetchOperations {
  async resolveManagedForgeReviewBase(
    args: ForgeReviewBaseArgs & { repoSelector: string; wakeWslDistro?: boolean }
  ): Promise<ForgeReviewBaseResult> {
    const repo = await this.resolveRepoSelector(args.repoSelector)
    if (isFolderRepo(repo)) {
      return { error: 'Folder mode does not support creating worktrees.' }
    }
    if (!isRepoOnCatalogHost(repo)) {
      return { error: 'The repository belongs to another execution host.' }
    }
    requireRepoLocalGitRoute(repo)
    const gitOptions = getLocalProjectGitExecOptions(this.requireStore(), repo)
    const { resolveForgeReviewStartPoint } =
      await import('../../../workspaces/creation/forge-review-start-point')
    return resolvePrStartPointUnlessWslStopped(
      { path: repo.path, wslDistro: gitOptions.wslDistro },
      { wakeWslDistro: args.wakeWslDistro },
      () => resolveForgeReviewStartPoint(repo, args, gitOptions)
    )
  }

  async resolveManagedPrBase(
    args: RuntimeGitHubWorktreeBaseArgs
  ): Promise<GitHubPrStartPoint | { error: string }> {
    const { resolveRuntimeGitHubWorktreeBase } =
      await import('../../integrations/github/runtime-github-worktree-base')
    return resolveRuntimeGitHubWorktreeBase(args, {
      store: this.store ? this.requireStore() : null,
      resolveRepo: (selector) => this.resolveRepoSelector(selector)
    })
  }

  async resolveManagedMrBase(
    args: RuntimeGitLabWorktreeBaseArgs
  ): Promise<
    { baseBranch: string; compareBaseRef?: string; pushTarget?: GitPushTarget } | { error: string }
  > {
    const { resolveRuntimeGitLabWorktreeBase } =
      await import('../../integrations/gitlab/runtime-gitlab-worktree-base')
    return resolveRuntimeGitLabWorktreeBase(args, {
      store: this.store ? this.requireStore() : null,
      resolveRepo: (selector) => this.resolveRepoSelector(selector)
    })
  }
}
