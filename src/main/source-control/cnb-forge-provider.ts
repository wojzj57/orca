import {
  probeGitRemoteIdentity,
  runGitProbeOnHost
} from '../workspaces/catalog/repo-git-remote-identity'
import { parseCnbRepository, type CnbRepository } from '../../shared/cnb/identity/cnb-repository'
import {
  cnbPullWebUrl,
  type CnbPullDetail,
  type CnbPullSummary
} from '../../shared/cnb/contracts/cnb-platform-reads'
import type { CnbCliLocation } from '../../shared/cnb/contracts/cnb-cli-contract'
import { cnbPullRequestNumberFromSafeInteger } from '../../shared/cnb/identity/cnb-pull-request'
import { readGitReviewBranchSources } from '../../shared/git/remotes/git-review-branch-source'
import { runCnbPlatformRead } from '../cnb/execution/cnb-platform-commands'
import { lookupLocalCnbPullHeadRef } from './cnb-pull-head-index'
import { hostedReviewSshConnectionId } from './hosted-review-execution-host'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from './hosted-review-git-options'
import type { HostedReviewInfo } from '../../shared/source-control/hosted-review/hosted-review-contracts'
import type { ForgeProvider, ForgeProviderRepositoryContext } from './forge-provider'
import type { ForgeReviewByNumberInput, ForgeReviewForBranchInput } from './forge-review-inputs'

const MAX_BRANCH_SCAN_PAGES = 20

/** The owning runtime runs CLI reads natively, or in the WSL distro that owns this repo. */
function cliLocation(options: HostedReviewExecutionOptions): CnbCliLocation {
  if (options.cnbPlatformScope) {
    const scope = options.cnbPlatformScope
    if ('error' in scope) {
      throw Object.assign(new Error(scope.error), { code: scope.error })
    }
    return scope.location
  }
  const wslDistro = getHostedReviewLocalGitOptions(options).wslDistro
  return wslDistro ? { kind: 'wsl', distro: wslDistro } : { kind: 'native' }
}

/** Hosted reviews use the same primary remote as the project catalog. */
async function cnbRepositoryForContext(
  context: ForgeProviderRepositoryContext
): Promise<CnbRepository | null> {
  if (hostedReviewSshConnectionId(context.executionHostId)) {
    return null
  }
  const { wslDistro, admissionTier } = getHostedReviewLocalGitOptions(context)
  const probe = await probeGitRemoteIdentity(context.repoPath, context.executionHostId, {
    wslDistro,
    admissionTier
  })
  if (probe.status === 'unavailable') {
    throw Object.assign(new Error('cnb_target_unavailable'), { code: 'cnb_target_unavailable' })
  }
  return probe.status === 'resolved' ? parseCnbRepository(probe.identity.remoteUrl) : null
}

function mapCnbPull(repository: CnbRepository, pull: CnbPullSummary): HostedReviewInfo {
  return {
    provider: 'cnb',
    number: Number(pull.number),
    title: pull.title,
    state: pull.state,
    url: cnbPullWebUrl(repository, pull.number),
    status: 'pending',
    updatedAt: pull.updatedAt ?? '',
    mergeable: 'UNKNOWN',
    ...(pull.headSha ? { headSha: pull.headSha } : {}),
    ...(pull.targetBranch ? { baseRefName: pull.targetBranch } : {})
  }
}

async function cnbBranchSource(input: ForgeReviewForBranchInput, branch: string) {
  const { wslDistro, admissionTier } = getHostedReviewLocalGitOptions(input)
  const sources = await readGitReviewBranchSources(
    async (args) => {
      const result = await runGitProbeOnHost(args, input.repoPath, input.executionHostId, {
        wslDistro,
        admissionTier
      })
      if (!result) {
        throw new Error('CNB review Git source is unavailable')
      }
      return result
    },
    [branch]
  )
  const source = sources.get(branch)
  if (!source || source instanceof Error) {
    return null
  }
  const repositories = source.urls.map(parseCnbRepository)
  const first = repositories[0]
  return first && repositories.every((repo) => repo?.path === first.path)
    ? { repository: first, branch: source.branchName }
    : null
}

function uniqueCnbPull(pulls: readonly CnbPullSummary[]): CnbPullSummary | null {
  if (pulls.length === 1) {
    return pulls[0]
  }
  const active = pulls.filter((pull) => pull.state === 'open' || pull.state === 'draft')
  return active.length === 1 ? active[0] : null
}

export function selectCnbBranchPull(
  pulls: readonly CnbPullSummary[],
  source: CnbRepository | null,
  currentHeadOid?: string | null
): CnbPullSummary | null {
  const candidates = source
    ? pulls.filter((pull) => pull.sourceRepository?.path === source.path)
    : pulls
  const exactHead = currentHeadOid
    ? candidates.filter((pull) => pull.headSha === currentHeadOid)
    : []
  if (exactHead.length > 0) {
    return source || exactHead.length === 1 ? uniqueCnbPull(exactHead) : null
  }
  return source ? uniqueCnbPull(candidates) : null
}

async function readPullDetail(
  repository: CnbRepository,
  number: string,
  location: CnbCliLocation
): Promise<CnbPullDetail | null> {
  const outcome = await runCnbPlatformRead({
    operation: 'get-pull',
    params: { operation: 'get-pull', repository, number },
    location
  })
  if (outcome.ok) {
    return outcome.value
  }
  if (outcome.code === 'cnb_not_found') {
    return null
  }
  throw Object.assign(new Error(outcome.code), { code: outcome.code })
}

async function readPullByNumber(
  repository: CnbRepository,
  number: string,
  options: HostedReviewExecutionOptions
): Promise<HostedReviewInfo | null> {
  const detail = await readPullDetail(repository, number, cliLocation(options))
  return detail ? mapCnbPull(repository, detail) : null
}

async function readPullByIndexedHead(
  input: ForgeReviewForBranchInput,
  repository: CnbRepository,
  location: CnbCliLocation,
  source: { repository: CnbRepository; branch: string }
): Promise<CnbPullDetail | null> {
  const head = input.currentHeadOid?.toLowerCase()
  if (!head) {
    return null
  }
  const number = await lookupLocalCnbPullHeadRef(input, repository, location)
  if (!number) {
    return null
  }
  const detail = await readPullDetail(repository, number, location).catch(() => null)
  return detail?.sourceRepository?.path === source.repository.path &&
    detail.sourceBranch === source.branch &&
    detail.headSha?.toLowerCase() === head
    ? detail
    : null
}

export const cnbForgeProvider = {
  id: 'cnb',
  supportsReviewCreation: false,
  resolveRepository: (context) => cnbRepositoryForContext(context).catch(() => null),
  async getReviewForBranch(input: ForgeReviewForBranchInput): Promise<HostedReviewInfo | null> {
    const repository = await cnbRepositoryForContext(input)
    if (!repository) {
      return null
    }
    if (input.linkedReviewNumber != null) {
      const number = cnbPullRequestNumberFromSafeInteger(input.linkedReviewNumber)
      return number ? readPullByNumber(repository, number, input) : null
    }
    const branch = input.branch.replace(/^refs\/heads\//, '')
    if (!branch) {
      return null
    }
    const source = await cnbBranchSource(input, branch)
    const sourceBranch = source?.branch ?? branch
    const location = cliLocation(input)
    const candidates: CnbPullSummary[] = []
    for (let page = 1; page <= MAX_BRANCH_SCAN_PAGES; page += 1) {
      const outcome = await runCnbPlatformRead({
        operation: 'list-pulls',
        params: { operation: 'list-pulls', repository, state: 'all', page, pageSize: 100 },
        location
      })
      if (!outcome.ok) {
        throw Object.assign(new Error(outcome.code), { code: outcome.code })
      }
      const pulls = outcome.value
      candidates.push(...pulls.items.filter((pull) => pull.sourceBranch === sourceBranch))
      if (!pulls.hasMore) {
        const match = selectCnbBranchPull(
          candidates,
          source?.repository ?? null,
          input.currentHeadOid
        )
        return match ? mapCnbPull(repository, match) : null
      }
      if (page === 1 && source) {
        const indexed = await readPullByIndexedHead(input, repository, location, source)
        if (indexed) {
          return mapCnbPull(repository, indexed)
        }
      }
    }
    throw Object.assign(new Error('cnb_output_limit'), { code: 'cnb_output_limit' })
  },
  async getReviewByNumber(input: ForgeReviewByNumberInput): Promise<HostedReviewInfo | null> {
    const repository = await cnbRepositoryForContext(input)
    const number = cnbPullRequestNumberFromSafeInteger(input.number)
    return repository && number ? readPullByNumber(repository, number, input) : null
  }
} satisfies ForgeProvider
