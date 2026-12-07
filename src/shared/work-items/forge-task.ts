import type { GongfengReviewLink } from '../gongfeng/gongfeng-review-binding'

export type ForgeTaskProvider = 'cnb' | 'gongfeng'
export type ForgeTaskKind = 'issue' | 'review'
export type ForgeTaskState = 'open' | 'closed' | 'merged' | 'draft'
export type ForgeTaskStateFilter = ForgeTaskState | 'all'

export type ForgeTaskPerson = { id: string; login: string; name?: string; typed?: boolean }
export type ForgeTask = {
  id: string
  number: string
  kind: ForgeTaskKind
  title: string
  url: string
  state: ForgeTaskState
  updatedAt?: string
  author?: string
  labels?: string[]
  assignees?: ForgeTaskPerson[]
  reviewers?: ForgeTaskPerson[]
  sourceBranch?: string
  sourceCloneUrl?: string
  sourceSha?: string
  targetBranch?: string
  actions?: {
    issueState?: boolean
    assignees?: boolean
    removeAssignees?: boolean
    reviewers?: boolean
  }
  mergeBlockedReason?: string
  gongfengReview?: GongfengReviewLink
}

export type ForgeTaskComment = { id: string; body: string; author?: string; createdAt?: string }
export type ForgeTaskDetail = { item: ForgeTask; body?: string; comments?: ForgeTaskComment[] }
export type ForgeTaskCheck = {
  id: string
  name: string
  state: 'passed' | 'failed' | 'pending' | 'skipped' | 'unknown'
  url?: string
}
export type ForgeTaskPage = { items: ForgeTask[]; hasMore: boolean }

export type ForgeTaskAction =
  | { kind: 'issue-state'; state: 'open' | 'closed' }
  | { kind: 'assignee' | 'reviewer'; personId: string; remove: boolean }
