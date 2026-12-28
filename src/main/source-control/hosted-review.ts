import type { StoredGongfengReview } from '#shared/gongfeng/gongfeng-review-binding'
import {
  githubRepoContext,
  withGitHubRepoExecution
} from '../github/repositories/github-repository-identity'
import type { ExecutionHostId } from '../../shared/execution-host/execution-host'
import type { GitRemoteIdentity } from '#shared/git/remotes/git-remote-identity'
import { parseCnbRepository } from '#shared/cnb/identity/cnb-repository'
import {
  cachedHostedReviewOutcome,
  type HostedReviewForBranchOutcome,
  type HostedReviewInfo
} from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { assertRemoteUrlReadable } from '../git/remotes/remote-url-probe'
import { GongfengError } from '../gongfeng/gongfeng-error'
import { gongfengForgeProvider, isGongfengOrigin } from './gongfeng-forge-provider'
import { forgetGiteaPullRequestReads } from '../gitea/pull-request-read-forgetting'
import type { ForgeProviderId } from './forge-provider'
import { getForgeProviderForRepository } from './forge-provider-detection'
import { hostedReviewSshConnectionId } from './hosted-review-execution-host'
import {
  readHostedReviewBranchCache,
  readUncachedHostedReviewBranch
} from './hosted-review-branch-cache'
import { cnbForgeProvider } from './cnb-forge-provider'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from './hosted-review-git-options'

function reviewLinkForProvider(
  input: Parameters<typeof readHostedReviewForBranch>[0],
  provider: ForgeProviderId
): { linkedReviewNumber?: number | null; fallbackReviewNumber?: number | null } {
  switch (provider) {
    case 'github':
      return {
        linkedReviewNumber: input.linkedGitHubPR ?? null,
        fallbackReviewNumber: input.linkedGitHubPR == null ? (input.fallbackGitHubPR ?? null) : null
      }
    case 'gongfeng':
      return {}
    case 'gitlab':
      return { linkedReviewNumber: input.linkedGitLabMR ?? null }
    case 'bitbucket':
      return { linkedReviewNumber: input.linkedBitbucketPR ?? null }
    case 'azure-devops':
      return { linkedReviewNumber: input.linkedAzureDevOpsPR ?? null }
    case 'gitea':
      return { linkedReviewNumber: input.linkedGiteaPR ?? null }
    case 'cnb':
      return { linkedReviewNumber: input.linkedCnbPR ?? null }
  }
}

export async function getHostedReviewForBranch(
  input: Parameters<typeof readHostedReviewForBranch>[0]
): Promise<HostedReviewInfo | null> {
  const outcome = await readHostedReviewForBranch(input)
  if (outcome.gongfengError) {
    throw new GongfengError(outcome.gongfengError)
  }
  return outcome.review
}

export async function readHostedReviewForBranch(
  input: {
    repoPath: string
    executionHostId: ExecutionHostId
    gitRemoteIdentity?: GitRemoteIdentity | null
    branch: string
    creationBaseBranch?: string
    linkedGitHubPR?: number | null
    fallbackGitHubPR?: number | null
    linkedGitLabMR?: number | null
    linkedBitbucketPR?: number | null
    linkedAzureDevOpsPR?: number | null
    linkedGongfengMR?: StoredGongfengReview | null
    linkedGiteaPR?: number | null
    linkedCnbPR?: number | null
    currentHeadOid?: string | null
    /** Selected-worktree surfaces earn per-minute pacing (#11532). */
    active?: boolean
    force?: boolean
    userRefresh?: boolean
    requireFreshAbsence?: boolean
  } & HostedReviewExecutionOptions
): Promise<HostedReviewForBranchOutcome> {
  const branchName = input.branch.replace(/^refs\/heads\//, '')
  // Detached HEAD skips branch lookup but still permits exact provider ids.
  if (
    !branchName &&
    input.linkedGitHubPR == null &&
    input.fallbackGitHubPR == null &&
    input.linkedGitLabMR == null &&
    input.linkedBitbucketPR == null &&
    input.linkedAzureDevOpsPR == null &&
    input.linkedGongfengMR == null &&
    input.linkedGiteaPR == null &&
    input.linkedCnbPR == null
  ) {
    return cachedHostedReviewOutcome(null)
  }

  const knownCnbRepository = input.gitRemoteIdentity
    ? parseCnbRepository(input.gitRemoteIdentity.remoteUrl)
    : null
  // Gongfeng uses the owning OS user's CLI session, independent of the GitHub account cache.
  if (!knownCnbRepository && (await isGongfengOrigin(input))) {
    try {
      const review = await gongfengForgeProvider.getReviewForBranch({
        ...input,
        branch: branchName,
        ...reviewLinkForProvider(input, 'gongfeng')
      })
      return { review, readOutcome: 'provider' }
    } catch (error) {
      return {
        review: null,
        readOutcome: 'cached',
        gongfengError: error instanceof GongfengError ? error.code : 'unavailable'
      }
    }
  }
  // The CLI session can change independently of the GitHub-scoped branch cache.
  const cnbRepository =
    knownCnbRepository ??
    (input.gitRemoteIdentity ? null : await cnbForgeProvider.resolveRepository(input))
  if (cnbRepository) {
    return readUncachedHostedReviewBranch({ ...input, branch: branchName }, () =>
      cnbForgeProvider.getReviewForBranch({
        ...input,
        branch: branchName,
        ...reviewLinkForProvider(input, 'cnb')
      })
    )
  }
  if (input.linkedGongfengMR != null) {
    return {
      review: null,
      readOutcome: 'cached',
      gongfengError: input.executionHostId === 'local' ? 'not-gongfeng' : 'unsupported-scope'
    }
  }

  const connectionId = hostedReviewSshConnectionId(input.executionHostId)
  return withGitHubRepoExecution(
    input.repoPath,
    connectionId,
    getHostedReviewLocalGitOptions(input),
    async () => {
      const context = githubRepoContext(
        input.repoPath,
        connectionId,
        getHostedReviewLocalGitOptions(input)
      )
      return lookup({
        ...input,
        localGitExecOptions: {
          ...getHostedReviewLocalGitOptions(input),
          ghAccount: context.ghAccount
        }
      })
    }
  )

  function lookup(resolvedInput: Parameters<typeof readHostedReviewForBranch>[0]) {
    const headOid = input.currentHeadOid?.trim() || null
    // Cache review API results by the resolved account and execution identity (#11532).
    return readHostedReviewBranchCache(
      { ...resolvedInput, branch: branchName },
      {
        headOid,
        ...(input.active === true ? { active: true } : {}),
        ...(input.force === true ? { force: true } : {}),
        ...(input.userRefresh === true ? { userRefresh: true } : {}),
        ...(input.requireFreshAbsence === true ? { requireFreshAbsence: true } : {})
      },
      async () => {
        const provider = await getForgeProviderForRepository(
          {
            repoPath: input.repoPath,
            executionHostId: input.executionHostId,
            ...(input.localGitExecOptions ? { localGitExecOptions: input.localGitExecOptions } : {})
          },
          { excludeCnb: true }
        )
        if (!provider) {
          // Detection swallows errors; probe reachability first so timeouts/relay loss cannot cache definitive no-review.
          await assertRemoteUrlReadable({
            repoPath: input.repoPath,
            // The probe is the leaf that still dials: it takes the SSH target, not the host id.
            connectionId: hostedReviewSshConnectionId(input.executionHostId),
            ...getHostedReviewLocalGitOptions(input)
          })
          return null
        }
        const providerOptions = provider.id === 'github' ? resolvedInput : input
        if (input.userRefresh === true && provider.id === 'gitea') {
          await forgetGiteaPullRequestReads({
            repoPath: input.repoPath,
            executionHostId: input.executionHostId,
            localGitExecOptions: getHostedReviewLocalGitOptions(input)
          })
        }
        return provider.getReviewForBranch({
          repoPath: input.repoPath,
          executionHostId: input.executionHostId,
          branch: branchName,
          ...(input.creationBaseBranch ? { creationBaseBranch: input.creationBaseBranch } : {}),
          ...(providerOptions.localGitExecOptions
            ? { localGitExecOptions: providerOptions.localGitExecOptions }
            : {}),
          currentHeadOid: headOid,
          ...(input.userRefresh === true ? { userRefresh: true } : {}),
          ...(input.active === true ? { active: true } : {}),
          ...reviewLinkForProvider(input, provider.id)
        })
      }
    )
  }
}
