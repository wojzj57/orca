import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  gongfengReviewLink,
  matchesGongfengReviewLink
} from '../../../../../../shared/gongfeng/gongfeng-review-binding'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { WorkspaceAttachment } from '../../../../../../shared/worktree/types'
import type { AppState } from '@/store/types'
import { isWorkspaceRepositoryAttachment } from '@/lib/workspace/references/worktree-attachment-editing'

export async function verifyGongfengAttachments(
  initial: readonly WorkspaceAttachment[],
  draft: WorkspaceAttachment[],
  repo: Repo | undefined,
  hostId: string | undefined,
  state: Pick<AppState, 'repos' | 'fetchHostedReviewForBranch'>
): Promise<WorkspaceAttachment[] | null> {
  const verified: WorkspaceAttachment[] = []
  for (const item of draft) {
    if (
      item.provider !== 'gongfeng' ||
      item.type !== 'mr' ||
      !item.url ||
      initial.some(
        (previous) =>
          previous.provider === 'gongfeng' &&
          (previous === item ||
            (previous.gongfengReview?.globalId !== undefined &&
              previous.gongfengReview.globalId === item.gongfengReview?.globalId &&
              previous.gongfengReview.projectId === item.gongfengReview.projectId)) &&
          previous.url === item.url &&
          previous.number === item.number
      )
    ) {
      verified.push(item)
      continue
    }
    const link = item.gongfengReview ?? gongfengReviewLink(item.url)
    const candidates = repo
      ? [repo]
      : state.repos.filter(
          (candidate) =>
            candidate.kind !== 'folder' &&
            getRepoExecutionHostId(candidate) === hostId &&
            isWorkspaceRepositoryAttachment(item, candidate)
        )
    if (!link || link.iid !== item.number || candidates.length !== 1) {
      return null
    }
    const owner = candidates[0]
    const review = await state
      .fetchHostedReviewForBranch(owner.path, 'HEAD', {
        force: true,
        userRefresh: true,
        repoId: owner.id,
        repoOwnerExecutionHostId: getRepoExecutionHostId(owner),
        exactReviewKey: JSON.stringify([
          'gongfeng-attachment',
          getRepoExecutionHostId(owner),
          owner.id,
          item.url
        ]),
        linkedGongfengMR: link
      })
      .catch(() => null)
    if (
      !review ||
      review.provider !== 'gongfeng' ||
      !review.gongfeng ||
      !matchesGongfengReviewLink(link, review)
    ) {
      return null
    }
    verified.push({
      ...item,
      url: review.url,
      gongfengReview: {
        ...link,
        projectId: review.gongfeng.projectId,
        globalId: review.gongfeng.globalId
      }
    })
  }
  return verified
}
