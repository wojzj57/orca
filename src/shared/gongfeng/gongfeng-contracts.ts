export const GONGFENG_RUNTIME_CAPABILITY = 'gongfeng.read.v1' as const
export const GONGFENG_GUARDED_READ_CAPABILITY = 'gongfeng.guarded-read.v1' as const
export const GONGFENG_ACCOUNT_SCOPE_CAPABILITY = 'gongfeng.account-scope.v1' as const
export const GONGFENG_TASK_ACTIONS_CAPABILITY = 'gongfeng.task-actions.v1' as const

export type GongfengScope = { kind: 'native' } | { kind: 'wsl'; distro: string }
export type GongfengErrorCode =
  | 'cli-missing'
  | 'cli-incompatible'
  | 'signed-out'
  | 'forbidden'
  | 'not-found'
  | 'not-gongfeng'
  | 'unsupported-scope'
  | 'unsupported-runtime'
  | 'disconnected'
  | 'timeout'
  | 'network'
  | 'invalid-response'
  | 'limit'
  | 'identity-mismatch'
  | 'invalid-input'
  | 'unavailable'
type GongfengFailure = { ok: false; error: GongfengErrorCode }
export type GongfengResult<T> = { ok: true; value: T } | GongfengFailure
export type GongfengRepositoryResult<T> = GongfengResult<T> & { scope?: GongfengScope }

export function gongfengFailure(error: GongfengErrorCode): GongfengFailure {
  return { ok: false, error }
}

export type GongfengStatus = {
  version: string
  username: string
  accountId: number
  osUser: string
}
export type GongfengAccountScopeResult =
  | { ok: true; value: { scope: GongfengScope; status: GongfengStatus } }
  | { ok: false; error: GongfengErrorCode | 'wsl-stopped'; scope?: GongfengScope }
export type GongfengProject = { id: number; path: string; defaultBranch: string | null }
export type GongfengItemState = 'opened' | 'closed' | 'merged' | 'all'
export type GongfengListOptions = {
  kind: 'issue' | 'mr'
  state: GongfengItemState
  page: number
  perPage: number
}
export type GongfengItem = {
  kind: 'issue' | 'mr'
  id: number
  iid: number
  projectId: number
  title: string
  state: string
  url: string
  updatedAt?: string
  author?: string
  assignee?: GongfengPerson
  labels?: string[]
  description?: string
}
export type GongfengPerson = { id: number; username: string; name?: string }
export type GongfengMr = GongfengItem & {
  kind: 'mr'
  isDraft?: boolean
  sourceProjectId: number
  targetProjectId: number
  sourceBranch: string
  targetBranch: string
  headSha?: string
  sourceCloneUrl?: string
  reviewers?: GongfengPerson[]
}

export function isGongfengMr(item: GongfengItem): item is GongfengMr {
  return (
    item.kind === 'mr' &&
    'sourceProjectId' in item &&
    typeof item.sourceProjectId === 'number' &&
    'targetProjectId' in item &&
    typeof item.targetProjectId === 'number' &&
    'sourceBranch' in item &&
    typeof item.sourceBranch === 'string' &&
    'targetBranch' in item &&
    typeof item.targetBranch === 'string'
  )
}
export type GongfengTaskIdentity = {
  kind: GongfengItem['kind']
  projectId: number
  id: number
  iid: number
  sourceProjectId?: number
  sourceBranch?: string
  headSha?: string
}
export type GongfengTaskComment = { id: number; body: string; author?: string; createdAt?: string }
export type GongfengTaskDetail = {
  item: GongfengItem
  comments?: GongfengTaskComment[]
}
export type GongfengTaskAction =
  | { kind: 'issue-state'; state: 'opened' | 'closed' }
  | { kind: 'assignee'; personId: number }
  | { kind: 'reviewer'; personId: number; remove: boolean }
export type GongfengPage<T> = { items: T[]; hasNextPage: boolean }
export type GongfengChecksIdentity = {
  projectId: number
  globalId: number
  iid: number
  sourceProjectId: number
  sourceBranch: string
}
export type GongfengReviewReceipt = Pick<GongfengChecksIdentity, 'globalId' | 'iid'>
export type GongfengCheck = {
  id?: number
  name: string
  status: string
  description: string | null
  url: string | null
}
export type GongfengChecks = { headSha: string; checks: GongfengCheck[] }
