import type {
  ForgeReviewBaseArgs,
  ForgeReviewBaseResult
} from '../../../../shared/work-items/forge-review-start-point'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { requireRepoLocalGitRoute } from '../../../workspaces/execution-host/repo-execution-host'
import { getLocalProjectGitExecOptions } from '../../../workspaces/execution-host/project-runtime-git-options'
import { resolvePrStartPointUnlessWslStopped } from '../../../github/pull-requests/start-points/pr-start-point-wsl-gate'
import { isRepoOnCatalogHost } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { RuntimeGitHubWorktreeBaseArgs } from '../../integrations/github/runtime-github-worktree-base'
import type { RuntimeGitLabWorktreeBaseArgs } from '../../integrations/gitlab/runtime-gitlab-worktree-base'

export type RuntimeWorktreeReviewBaseHost = {
  getStore(): RuntimeStore | null
  resolveRepoSelector(selector: string): Promise<Repo>
}

export class RuntimeWorktreeReviewBase {
  async resolveManagedForgeReviewBase(
    args: ForgeReviewBaseArgs & { repoSelector: string; wakeWslDistro?: boolean }
  ): Promise<ForgeReviewBaseResult> {
    const repo = await this.host.resolveRepoSelector(args.repoSelector)
    if (isFolderRepo(repo)) {
      return { error: 'Folder mode does not support creating worktrees.' }
    }
    if (!isRepoOnCatalogHost(repo)) {
      return { error: 'The repository belongs to another execution host.' }
    }
    requireRepoLocalGitRoute(repo)
    const gitOptions = getLocalProjectGitExecOptions(this.host.getStore()!, repo)
    const { resolveForgeReviewStartPoint } =
      await import('../../../workspaces/creation/forge-review-start-point')
    return resolvePrStartPointUnlessWslStopped(
      { path: repo.path, wslDistro: gitOptions.wslDistro },
      { wakeWslDistro: args.wakeWslDistro },
      () => resolveForgeReviewStartPoint(repo, args, gitOptions)
    )
  }

  constructor(private readonly host: RuntimeWorktreeReviewBaseHost) {}

  async resolveForPullRequest(args: RuntimeGitHubWorktreeBaseArgs) {
    const { resolveRuntimeGitHubWorktreeBase } =
      await import('../../integrations/github/runtime-github-worktree-base')
    return resolveRuntimeGitHubWorktreeBase(args, this.deps())
  }

  async resolveForMergeRequest(args: RuntimeGitLabWorktreeBaseArgs) {
    const { resolveRuntimeGitLabWorktreeBase } =
      await import('../../integrations/gitlab/runtime-gitlab-worktree-base')
    return resolveRuntimeGitLabWorktreeBase(args, this.deps())
  }

  private deps() {
    return {
      store: this.host.getStore(),
      resolveRepo: (selector: string) => this.host.resolveRepoSelector(selector)
    }
  }
}
