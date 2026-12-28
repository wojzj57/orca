import { parseCnbRepository } from '../../../../../shared/cnb/identity/cnb-repository'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { parseGongfengRemote } from '../../../../../shared/gongfeng/gongfeng-remote'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { ForgeTaskProvider } from '../../../../../shared/work-items/forge-task'
import type { RpcResultByMethod } from '../../../../../shared/rpc-contract/rpc-result-by-method'
import type {
  ForgeReviewBaseArgs,
  ForgeReviewStartPoint
} from '../../../../../shared/work-items/forge-review-start-point'
import { translate } from '@/i18n/i18n'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'

export function getForgeReviewRepositoryPath(
  repo: Repo,
  provider: ForgeTaskProvider
): string | null {
  const url = repo.gitRemoteIdentity?.remoteUrl ?? ''
  return provider === 'cnb' ? (parseCnbRepository(url)?.path ?? null) : parseGongfengRemote(url)
}

export async function resolveForgeReviewStartPointForRepo(
  repo: Repo,
  repositoryPath: string,
  args: ForgeReviewBaseArgs
): Promise<ForgeReviewStartPoint> {
  const target = ipcOrRuntimeTargetForHostId(getRepoExecutionHostId(repo))
  if (!target) {
    throw new Error(
      translate(
        'forgeTasks.errors.hostUnavailable',
        'The project host is unavailable. Refresh the project and retry.'
      )
    )
  }
  if (getForgeReviewRepositoryPath(repo, args.provider) !== repositoryPath) {
    throw new Error(
      translate(
        'forgeTasks.errors.reviewRepositoryMismatch',
        'This host does not have the repository for the selected review. Choose another project host.'
      )
    )
  }
  const request = { ...args, wakeWslDistro: true }
  const result =
    target.kind === 'local'
      ? await window.api.worktrees.resolveForgeReviewBase({ repoId: repo.id, ...request })
      : await callRuntimeRpc<RpcResultByMethod['worktree.resolveForgeReviewBase']>(
          target,
          'worktree.resolveForgeReviewBase',
          {
            repo: repo.id,
            ...request
          },
          { timeoutMs: 90_000 }
        )
  if ('error' in result) {
    throw new Error(result.error)
  }
  return result
}
