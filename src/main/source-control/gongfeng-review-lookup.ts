import { matchesGongfengReviewLink } from '../../shared/gongfeng/gongfeng-review-binding'
import { createGitReviewBranchSourceResolver } from '../../shared/git/remotes/git-review-branch-source'
import { isSafeGitRefName } from '../../shared/git/status/git-status-upstream-ref'
import { parseGongfengRemote } from '../../shared/gongfeng/gongfeng-remote'
import type { GongfengMr, GongfengProject } from '../../shared/gongfeng/gongfeng-contracts'
import type { HostedReviewInfo } from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { readRemoteUrl } from '../git/remotes/remote-url-probe'
import { resolveHostedReviewTrackingBaseRef } from './hosted-review-creation-git-state'
import { normalizeHostedReviewBaseRef } from '../../shared/source-control/hosted-review/hosted-review-refs'
import { requireReachableGitRoute } from '../providers/execution-host-provider-dispatch'
import {
  getGongfengBranchHead,
  getGongfengMr,
  getGongfengProject,
  listGongfengMrs
} from '../gongfeng/gongfeng-client'
import { GongfengError } from '../gongfeng/gongfeng-error'
import type { ForgeProviderRepositoryContext } from './forge-provider'
import type { ForgeReviewForBranchInput } from './forge-review-inputs'
import { getHostedReviewLocalGitOptions } from './hosted-review-git-options'
import {
  findGongfengReview,
  sameGongfengReview,
  type GongfengReviewSelector
} from './gongfeng-review-identity'
import {
  gongfengSubmissionConfirmation,
  gongfengSubmissionKey,
  readExactGongfengReceipt,
  reconcileKnownGongfengReceipt
} from './gongfeng-review-submission'

export async function resolveGongfengBase(
  context: ForgeProviderRepositoryContext,
  base: string,
  project: GongfengProject
) {
  const resolved = await resolveHostedReviewTrackingBaseRef(
    base,
    context.repoPath,
    context.executionHostId,
    context
  )
  const branch = normalizeHostedReviewBaseRef(resolved)
  if (base.startsWith('refs/heads/') || base === branch) {
    return branch
  }
  const prefix = base.replace(/^refs\/remotes\//, '')
  const remote = prefix.slice(0, -(branch.length + 1))
  if (!remote) {
    return null
  }
  const url = await readRemoteUrl(
    { repoPath: context.repoPath, ...getHostedReviewLocalGitOptions(context) },
    remote
  )
  return url && parseGongfengRemote(url.trim()) === project.path ? branch : null
}

export async function resolveGongfengSource(
  context: ForgeProviderRepositoryContext,
  branch: string,
  expectedHead?: string | null
) {
  requireReachableGitRoute(context.executionHostId)
  if (!isSafeGitRefName(`refs/heads/${branch}`)) {
    throw new GongfengError('invalid-input')
  }
  const runGit = (args: string[]) =>
    gitExecFileAsync(args, { cwd: context.repoPath, ...getHostedReviewLocalGitOptions(context) })
  const [resolver, head] = await Promise.all([
    createGitReviewBranchSourceResolver(runGit),
    runGit(['rev-parse', '--verify', `refs/heads/${branch}^{commit}`])
  ]).catch(() => {
    throw new GongfengError('unavailable')
  })
  const source = resolver.resolve(branch)
  if (source instanceof Error || source.pushBranchName === null) {
    throw new GongfengError('identity-mismatch')
  }
  const paths = new Set(source.urls.map(parseGongfengRemote))
  const [path] = paths
  if (paths.size !== 1 || !path) {
    throw new GongfengError('identity-mismatch')
  }
  const project = await getGongfengProject(context, path)
  const sourceBranch = source.pushBranchName ?? source.branchName
  const headSha = await getGongfengBranchHead(context, project.id, sourceBranch)
  const checkoutHead = head.stdout.trim()
  if (expectedHead && expectedHead !== checkoutHead) {
    throw new GongfengError('identity-mismatch')
  }
  return { projectId: project.id, branch: sourceBranch, headSha, pushed: checkoutHead === headSha }
}

export async function lookupGongfengReview(
  context: ForgeProviderRepositoryContext,
  project: GongfengProject,
  selector: GongfengReviewSelector,
  expectedHead?: string | null,
  expectedGlobalId?: number
): Promise<HostedReviewInfo | null> {
  const row = await findGongfengReview(selector, (page, perPage) =>
    listGongfengMrs(context, project, {
      page,
      perPage,
      state: selector.iid === undefined ? 'opened' : 'all'
    })
  )
  if (!row) {
    return null
  }
  if (expectedGlobalId !== undefined && row.id !== expectedGlobalId) {
    throw new GongfengError('identity-mismatch')
  }
  const confirmSubmission = gongfengSubmissionConfirmation(row)
  const mr = await getGongfengMr(context, project, row.id)
  if (!sameGongfengReview(row, mr)) {
    throw new GongfengError('identity-mismatch')
  }
  const review = mapGongfengReview(mr)
  if (mr.state !== 'opened') {
    if (mr.headSha) {
      review.headSha = mr.headSha
    }
  } else {
    try {
      const head = await getGongfengBranchHead(context, row.sourceProjectId, row.sourceBranch)
      if ((expectedHead && head !== expectedHead) || (mr.headSha && head !== mr.headSha)) {
        throw new GongfengError('identity-mismatch')
      }
      review.headSha = head
    } catch (error) {
      if (selector.iid === undefined) {
        throw error
      }
      review.gongfengHeadError = error instanceof GongfengError ? error.code : 'unavailable'
    }
  }
  const receipt = confirmSubmission?.()
  if (receipt) {
    if (receipt.globalId !== mr.id || receipt.iid !== mr.iid) {
      await readExactGongfengReceipt(
        gongfengSubmissionKey(mr.targetProjectId, mr.sourceBranch, mr.targetBranch),
        { id: receipt.globalId, iid: receipt.iid },
        (id) => readGongfengReceipt(context, project, id)
      )
    }
    review.gongfengCreationReceipt = receipt
  }
  return review
}

export async function readGongfengReceipt(
  context: ForgeProviderRepositoryContext,
  project: GongfengProject,
  globalId: number
): Promise<HostedReviewInfo> {
  return mapGongfengReview(await getGongfengMr(context, project, globalId))
}

function mapGongfengReview(mr: GongfengMr): HostedReviewInfo {
  const state = mr.state === 'opened' ? 'open' : mr.state
  if (state !== 'open' && state !== 'closed' && state !== 'merged') {
    throw new GongfengError('invalid-response')
  }
  return {
    provider: 'gongfeng',
    number: mr.iid,
    title: mr.title,
    state,
    url: mr.url,
    status: 'neutral',
    mergeable: 'UNKNOWN',
    updatedAt: mr.updatedAt ?? '',
    baseRefName: mr.targetBranch,
    gongfeng: {
      projectId: mr.targetProjectId,
      iid: mr.iid,
      globalId: mr.id,
      sourceProjectId: mr.sourceProjectId,
      sourceBranch: mr.sourceBranch
    }
  }
}

export async function getGongfengReviewForBranch(input: ForgeReviewForBranchInput) {
  const project = await getGongfengProject(input)
  const link = input.linkedGongfengMR
  if (
    link != null &&
    (typeof link === 'number' ||
      link.projectPath !== project.path ||
      (link.projectId !== undefined && link.projectId !== project.id))
  ) {
    throw new GongfengError('identity-mismatch')
  }
  const source =
    !link && input.branch && input.branch !== 'HEAD'
      ? await resolveGongfengSource(input, input.branch, input.currentHeadOid)
      : undefined
  if (!source && !link) {
    throw new GongfengError('identity-mismatch')
  }
  const known =
    source?.projectId === project.id && input.creationBaseBranch
      ? reconcileKnownGongfengReceipt(
          gongfengSubmissionKey(project.id, source.branch, input.creationBaseBranch),
          (id) => readGongfengReceipt(input, project, id)
        )
      : undefined
  const review = await (known ??
    lookupGongfengReview(
      input,
      project,
      {
        projectId: project.id,
        iid: link?.iid,
        source,
        targetBranch: link ? undefined : input.creationBaseBranch
      },
      source?.headSha,
      link?.globalId
    ))
  if (
    input.creationBaseBranch &&
    review?.gongfengCreationReceipt &&
    (review.gongfengCreationReceipt.globalId !== review.gongfeng?.globalId ||
      review.gongfengCreationReceipt.iid !== review.number)
  ) {
    throw new GongfengError('identity-mismatch')
  }
  if (link && (!review || !matchesGongfengReviewLink(link, review))) {
    throw new GongfengError('identity-mismatch')
  }
  return { project, source, review }
}
