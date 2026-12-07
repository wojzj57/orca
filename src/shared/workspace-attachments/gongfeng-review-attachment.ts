import { GONGFENG_SITE } from '../gongfeng/gongfeng-remote'
import {
  gongfengReviewLink,
  type GongfengReviewLink,
  type StoredGongfengReview
} from '../gongfeng/gongfeng-review-binding'
import type { WorkspaceAttachment } from '../worktree/types'

export function gongfengAttachmentLink(item: WorkspaceAttachment): StoredGongfengReview {
  const binding = item.gongfengReview
  return binding?.projectId && binding.globalId ? binding : item.number
}

export function gongfengLinkAttachment(link: GongfengReviewLink): WorkspaceAttachment {
  return {
    provider: 'gongfeng',
    type: 'mr',
    number: link.iid,
    gongfengReview: link,
    url: `${GONGFENG_SITE}/${link.projectPath}/merge_requests/${link.iid}`
  }
}

export function restoredGongfengSelection(
  meta:
    | { linkedGongfengMR?: StoredGongfengReview | null; linkedItems?: WorkspaceAttachment[] }
    | undefined
) {
  const selected = meta?.linkedGongfengMR
  if (typeof selected !== 'number') {
    return selected?.projectId && selected.globalId ? selected : (selected?.iid ?? null)
  }
  const candidates = meta?.linkedItems?.filter(
    (item) =>
      item.provider === 'gongfeng' && item.type === 'mr' && item.number === selected && item.url
  )
  return candidates?.length === 1 ? gongfengAttachmentLink(candidates[0]) : selected
}

export function selectedWorkspaceReviewMatches(
  value: StoredGongfengReview | null | undefined,
  item: WorkspaceAttachment
) {
  if (typeof value !== 'object' || !value) {
    return value === item.number
  }
  const candidate = gongfengAttachmentLink(item)
  return (
    typeof candidate === 'object' &&
    candidate.iid === value.iid &&
    candidate.projectPath === value.projectPath &&
    (value.projectId === undefined || candidate.projectId === value.projectId) &&
    (value.globalId === undefined || candidate.globalId === value.globalId)
  )
}

export function readGongfengAttachmentBinding(
  item: WorkspaceAttachment,
  bound: unknown
): GongfengReviewLink | null {
  if (!bound || typeof bound !== 'object' || !('iid' in bound) || !('projectPath' in bound)) {
    return null
  }
  const route = item.url && gongfengReviewLink(item.url)
  const projectId = 'projectId' in bound ? bound.projectId : undefined
  const globalId = 'globalId' in bound ? bound.globalId : undefined
  if (
    !route ||
    route.iid !== item.number ||
    bound.iid !== route.iid ||
    bound.projectPath !== route.projectPath
  ) {
    return null
  }
  if (projectId === undefined && globalId === undefined) {
    return route
  }
  if (!positiveId(projectId) || !positiveId(globalId)) {
    return null
  }
  return { ...route, projectId, globalId }
}

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
