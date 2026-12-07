import { sameGongfengCreateIdentity } from '../../shared/gongfeng/gongfeng-review-binding'
import { isGongfengRemote } from '../../shared/gongfeng/gongfeng-remote'
import {
  getGongfengBranchHead,
  createGongfengMr,
  getGongfengProject
} from '../gongfeng/gongfeng-client'
import { GongfengError } from '../gongfeng/gongfeng-error'
import { readRemoteUrl } from '../git/remotes/remote-url-probe'
import { isStableMissingGitRemoteError } from '../git/remotes/stable-missing-git-remote-error'
import type { ForgeProvider, ForgeProviderRepositoryContext } from './forge-provider'
import { getCurrentBranchAndHead } from './hosted-review-creation-git-state'
import { getHostedReviewLocalGitOptions } from './hosted-review-git-options'
import { hostedReviewSshConnectionId } from './hosted-review-execution-host'
import {
  getGongfengReviewForBranch,
  resolveGongfengBase,
  lookupGongfengReview,
  readGongfengReceipt,
  resolveGongfengSource
} from './gongfeng-review-lookup'
import {
  gongfengCreateFailure,
  gongfengSubmissionKey,
  submitGongfengReview
} from './gongfeng-review-submission'

export async function isGongfengOrigin(context: ForgeProviderRepositoryContext): Promise<boolean> {
  try {
    const url = await readRemoteUrl(
      {
        repoPath: context.repoPath,
        connectionId: hostedReviewSshConnectionId(context.executionHostId),
        ...getHostedReviewLocalGitOptions(context)
      },
      'origin'
    )
    return !!url && isGongfengRemote(url)
  } catch (error) {
    if (isStableMissingGitRemoteError(error)) {
      return false
    }
    throw error
  }
}

export function gongfengFormChanged() {
  return {
    ok: false,
    code: 'validation',
    reason: 'gongfeng_form_changed',
    error:
      'The Gongfeng project, push branch, or commit changed. Refresh the form and confirm the project and branches before creating the MR.'
  } as const
}

export const gongfengForgeProvider = {
  id: 'gongfeng',
  supportsReviewCreation: true,
  resolveRepository: isGongfengOrigin,
  getReviewForBranch: async (input) => (await getGongfengReviewForBranch(input)).review,
  async getReviewByNumber(input) {
    const project = await getGongfengProject(input)
    return lookupGongfengReview(input, project, { projectId: project.id, iid: input.number })
  },
  async createReview(repoPath, input, executionHostId, options = {}) {
    if (input.draft || !input.title.trim() || !input.base.trim()) {
      return {
        ok: false,
        code: 'validation',
        error:
          'Choose a pushed source and target, enter a title, and create a non-draft Gongfeng MR.'
      }
    }
    const context = { repoPath, executionHostId, ...options }
    try {
      const { branch, headOid } = await getCurrentBranchAndHead(repoPath, executionHostId, options)
      if (!headOid || (input.head && input.head.replace(/^refs\/heads\//, '') !== branch)) {
        throw new GongfengError('identity-mismatch')
      }
      const [source, project] = await Promise.all([
        resolveGongfengSource(context, branch, headOid),
        getGongfengProject(context)
      ])
      if (
        !sameGongfengCreateIdentity(input.expectedGongfeng, {
          projectId: project.id,
          projectPath: project.path,
          sourceProjectId: source.projectId,
          sourceBranch: source.branch,
          headSha: source.headSha
        })
      ) {
        return gongfengFormChanged()
      }
      if (!source.pushed) {
        return {
          ok: false,
          code: 'validation',
          reason: 'needs_push',
          error: 'Push the source branch before creating a Gongfeng MR.'
        }
      }
      const targetBranch = await resolveGongfengBase(context, input.base, project)
      if (source.projectId !== project.id || !targetBranch) {
        return {
          ok: false,
          code: 'validation',
          reason: 'fork_head_unsupported',
          error: 'Gongfeng can only create a merge request within one project.'
        }
      }
      if (source.branch === targetBranch) {
        return {
          ok: false,
          code: 'validation',
          reason: 'same_base_branch',
          error: 'Select a different target branch.'
        }
      }
      const key = gongfengSubmissionKey(project.id, source.branch, targetBranch)
      return await submitGongfengReview(key, {
        findExisting: async () => {
          const review = await lookupGongfengReview(
            context,
            project,
            { projectId: project.id, source, targetBranch },
            headOid
          )
          const [checkout, current, target] = await Promise.all([
            getCurrentBranchAndHead(repoPath, executionHostId, options),
            resolveGongfengSource(context, branch, headOid),
            getGongfengProject(context),
            getGongfengBranchHead(context, project.id, targetBranch)
          ])
          if (
            !current.pushed ||
            checkout.branch !== branch ||
            checkout.headOid !== headOid ||
            current.projectId !== source.projectId ||
            current.branch !== source.branch ||
            target.id !== project.id ||
            target.path !== project.path
          ) {
            throw new GongfengError('identity-mismatch')
          }
          return review
        },
        readReceipt: (globalId) => readGongfengReceipt(context, project, globalId),
        submit: () =>
          createGongfengMr(context, project, {
            sourceBranch: source.branch,
            targetBranch,
            title: input.title,
            description: input.body
          })
      })
    } catch (error) {
      return gongfengCreateFailure(error)
    }
  }
} satisfies ForgeProvider
