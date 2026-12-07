import type { GongfengChecksIdentity } from '../../../../../../shared/gongfeng/gongfeng-contracts'
import { gongfengReviewLink } from '../../../../../../shared/gongfeng/gongfeng-review-binding'
import type { StoredGongfengReview } from '../../../../../../shared/gongfeng/gongfeng-review-binding'
import type { HostedReviewProvider } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'

type WorktreeReviewLink = Partial<{
  linkedPR: number
  linkedGitLabMR: number
  linkedBitbucketPR: number
  linkedAzureDevOpsPR: number
  linkedGongfengMR: StoredGongfengReview
  linkedGiteaPR: number
}>

type HostedReviewLookupLink = Partial<{
  linkedGitHubPR: number
  linkedGitLabMR: number
  linkedBitbucketPR: number
  linkedAzureDevOpsPR: number
  linkedGongfengMR: StoredGongfengReview
  linkedGiteaPR: number
}>

export type CreatedHostedReviewLink = {
  worktree: WorktreeReviewLink
  lookup: HostedReviewLookupLink
}

export function resolveCreatedHostedReviewLink(
  provider: HostedReviewProvider,
  number: number,
  url?: string,
  gongfeng?: GongfengChecksIdentity
): CreatedHostedReviewLink {
  switch (provider) {
    case 'github':
      return { worktree: { linkedPR: number }, lookup: { linkedGitHubPR: number } }
    case 'gongfeng': {
      const verified = url && gongfeng ? gongfengReviewLink(url, gongfeng) : null
      const link = verified?.iid === number ? verified : number
      return { worktree: { linkedGongfengMR: link }, lookup: { linkedGongfengMR: link } }
    }
    case 'gitlab':
      return { worktree: { linkedGitLabMR: number }, lookup: { linkedGitLabMR: number } }
    case 'azure-devops':
      return {
        worktree: { linkedAzureDevOpsPR: number },
        lookup: { linkedAzureDevOpsPR: number }
      }
    case 'gitea':
      return { worktree: { linkedGiteaPR: number }, lookup: { linkedGiteaPR: number } }
    case 'bitbucket':
      return { worktree: { linkedBitbucketPR: number }, lookup: { linkedBitbucketPR: number } }
    case 'cnb':
    case 'unsupported':
      return { worktree: {}, lookup: {} }
  }
}
