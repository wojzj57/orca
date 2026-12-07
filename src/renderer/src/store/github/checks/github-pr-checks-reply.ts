import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PRCheckDetail } from '../../../../../shared/github/checks/check-types'
import type { PRInfo } from '../../../../../shared/github/pull-requests/pull-request-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { AppState } from '../../types'
import type { GitHubSlice } from '../github-slice-contract'
import { hostedReviewOwnerIpcArgs } from '../../slices/hosted-review/hosted-review-cache-state'
import {
  getGitHubSourceTarget,
  getGitHubWorkItemRequestContext
} from '../work-items/work-item-routing'

export function githubPRChecksReply(args: {
  get: () => AppState
  repo: Repo | undefined
  repoId: string | undefined
  repoPath: string
  prNumber: number
  headSha: string | undefined
  prRepo: PRInfo['prRepo'] | null | undefined
  noCache: boolean
  userRefresh: boolean
  options?: Parameters<GitHubSlice['fetchPRChecks']>[5]
}): Promise<PRCheckDetail[]> {
  const requestContext = getGitHubWorkItemRequestContext(
    args.get(),
    getGitHubSourceTarget(args.get(), args.repo, args.options?.sourceContext),
    args.repoId ?? args.repoPath,
    args.repoPath,
    args.options?.sourceContext
  )
  return requestContext.target.kind === 'environment'
    ? callRuntimeRpc<PRCheckDetail[]>(
        { kind: 'environment', environmentId: requestContext.target.environmentId },
        'github.prChecks',
        {
          repo: requestContext.target.runtimeRepoId,
          prNumber: args.prNumber,
          headSha: args.headSha,
          prRepo: args.prRepo ?? null,
          noCache: args.noCache,
          ...(args.userRefresh ? { userRefresh: true } : {}),
          ...(args.options?.background && !args.noCache ? { reason: 'swr' } : {})
        },
        { timeoutMs: 30_000 }
      )
    : window.api.gh.prChecks({
        repoPath: args.repoPath,
        repoId: args.repoId,
        prNumber: args.prNumber,
        headSha: args.headSha,
        prRepo: args.prRepo ?? null,
        noCache: args.noCache,
        ...hostedReviewOwnerIpcArgs(args.options),
        sourceContext: args.options?.sourceContext,
        ...(args.userRefresh ? { userRefresh: true } : {})
      })
}
