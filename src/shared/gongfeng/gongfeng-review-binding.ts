import type { GongfengChecksIdentity } from './gongfeng-contracts'
import { GONGFENG_SITE, isGongfengProjectPath } from './gongfeng-remote'

export const GONGFENG_BOUND_REVIEW_CAPABILITY = 'gongfeng.bound-review.v1' as const

export type GongfengCreateIdentity = {
  projectId: number
  projectPath: string
  sourceProjectId: number
  sourceBranch: string
  headSha: string
}

export function sameGongfengCreateIdentity(
  expected: GongfengCreateIdentity | undefined,
  actual: GongfengCreateIdentity | undefined
): boolean {
  return Boolean(
    expected &&
    actual &&
    expected.projectId === actual.projectId &&
    expected.projectPath === actual.projectPath &&
    expected.sourceProjectId === actual.sourceProjectId &&
    expected.sourceBranch === actual.sourceBranch &&
    expected.headSha === actual.headSha
  )
}

export type GongfengReviewLink = {
  iid: number
  projectPath: string
  projectId?: number
  globalId?: number
}

/** Numbers from earlier workspace metadata carry no evidence of the owning project. */
export type StoredGongfengReview = number | GongfengReviewLink

export function sameStoredGongfengReview(
  a: StoredGongfengReview | null | undefined,
  b: StoredGongfengReview | null | undefined
) {
  if (a === b) {
    return true
  }
  return (
    typeof a === 'object' &&
    a != null &&
    typeof b === 'object' &&
    b != null &&
    a.iid === b.iid &&
    a.projectPath === b.projectPath &&
    a.projectId === b.projectId &&
    a.globalId === b.globalId
  )
}

export function gongfengReviewNumber(link: StoredGongfengReview | null | undefined): number | null {
  return typeof link === 'number' ? link : (link?.iid ?? null)
}

export function isPositiveReviewLink(link: StoredGongfengReview | null | undefined): boolean {
  const number = gongfengReviewNumber(link)
  return number !== null && Number.isSafeInteger(number) && number > 0
}

export function gongfengReviewLink(
  url: string,
  identity?: GongfengChecksIdentity
): GongfengReviewLink | null {
  if (!url.startsWith(`${GONGFENG_SITE}/`)) {
    return null
  }
  const match = /^(.+)\/merge_requests\/([1-9]\d*)\/?$/.exec(url.slice(GONGFENG_SITE.length + 1))
  if (!match) {
    return null
  }
  let projectPath: string
  try {
    if (/%2f/i.test(match[1])) {
      return null
    }
    projectPath = decodeURIComponent(match[1])
  } catch {
    return null
  }
  if (!isGongfengProjectPath(projectPath)) {
    return null
  }
  const iid = Number(match[2])
  if (!Number.isSafeInteger(iid) || (identity && identity.iid !== iid)) {
    return null
  }
  return {
    iid,
    projectPath,
    ...(identity && { projectId: identity.projectId, globalId: identity.globalId })
  }
}

export function matchesGongfengReviewLink(
  link: StoredGongfengReview | null | undefined,
  review: { number: number; url: string; gongfeng?: GongfengChecksIdentity }
): boolean {
  if (!link || typeof link === 'number' || !review.gongfeng || link.iid !== review.number) {
    return false
  }
  const actual = gongfengReviewLink(review.url, review.gongfeng)
  return Boolean(
    actual &&
    actual.projectPath === link.projectPath &&
    (link.projectId === undefined || link.projectId === actual.projectId) &&
    (link.globalId === undefined || link.globalId === actual.globalId)
  )
}
