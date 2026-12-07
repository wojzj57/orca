import type {
  GongfengCheck,
  GongfengItem,
  GongfengMr,
  GongfengPerson,
  GongfengTaskComment,
  GongfengProject
} from '../../shared/gongfeng/gongfeng-contracts'
import { GONGFENG_SITE } from '../../shared/gongfeng/gongfeng-remote'
import { isBranchNameValid } from '../../shared/git/branch-switch-target'
import { GongfengError } from './gongfeng-error'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new GongfengError('invalid-response')
  }
  return value
}

function isValidId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function id(value: unknown): number {
  if (!isValidId(value)) {
    throw new GongfengError('invalid-response')
  }
  return value
}

export function textField(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new GongfengError('invalid-response')
  }
  return value
}

export function branchName(value: unknown): string {
  const name = textField(value, 1024)
  if (!isBranchNameValid(name)) {
    throw new GongfengError('invalid-response')
  }
  return name
}

function optionalText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length <= max && !value.includes('\0')
    ? value
    : undefined
}

export function gongfengPerson(value: unknown): GongfengPerson | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const row = record(value)
  if (!isValidId(row.id)) {
    return undefined
  }
  const username = optionalText(row.username, 256)
  if (!username) {
    return undefined
  }
  const name = optionalText(row.name, 256)
  return { id: row.id, username, ...(name && { name }) }
}

function timestamp(value: unknown): string | undefined {
  const raw = optionalText(value, 64)
  return raw && Number.isFinite(Date.parse(raw)) ? raw : undefined
}

function labels(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 30) {
    return undefined
  }
  const valid = value.filter(
    (label): label is string => typeof label === 'string' && label.length <= 128
  )
  return valid.length === value.length ? valid : undefined
}

export function gongfengComment(value: unknown): GongfengTaskComment {
  const row = record(value)
  const author = gongfengPerson(row.author)?.username
  const createdAt = timestamp(row.created_at)
  return {
    id: id(row.id),
    body: optionalText(row.body, 32_768) ?? '',
    ...(author && { author }),
    ...(createdAt && { createdAt })
  }
}

export function fullSha(value: unknown): string | undefined {
  return typeof value === 'string' && /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(value)
    ? value.toLowerCase()
    : undefined
}

export function pageRows(value: unknown, perPage: number): unknown[] {
  if (!Array.isArray(value)) {
    throw new GongfengError('invalid-response')
  }
  if (value.length > perPage) {
    throw new GongfengError('limit')
  }
  return value
}

export function gongfengItem(
  kind: GongfengItem['kind'],
  row: Record<string, unknown>,
  project: GongfengProject
): GongfengItem {
  const iid = id(row.iid)
  const projectId = kind === 'mr' ? id(row.target_project_id) : row.project_id
  if (projectId != null && projectId !== project.id) {
    throw new GongfengError('identity-mismatch')
  }
  const updatedAt = timestamp(row.updated_at)
  const author = gongfengPerson(row.author)?.username
  const assignee = gongfengPerson(row.assignee)
  const description = optionalText(row.description, 32_768)
  const itemLabels = labels(row.labels)
  return {
    kind,
    id: id(row.id),
    iid,
    projectId: project.id,
    title: textField(row.title, 4096).slice(0, 512),
    state: textField(row.state, 32),
    url: `${GONGFENG_SITE}/${project.path}/${kind === 'issue' ? 'issues' : 'merge_requests'}/${iid}`,
    ...(updatedAt && { updatedAt }),
    ...(author && { author }),
    ...(assignee && { assignee }),
    ...(itemLabels && { labels: itemLabels }),
    ...(description && { description })
  }
}

export function gongfengMr(value: unknown, project: GongfengProject): GongfengMr {
  const row = record(value)
  const refs = row.diff_refs ? record(row.diff_refs) : undefined
  const headSha = fullSha(refs?.head_sha ?? row.head_sha ?? row.sha)
  const reviewers = Array.isArray(row.reviewers) ? row.reviewers.map(gongfengPerson) : undefined
  const validReviewers = reviewers?.filter(
    (person): person is GongfengPerson => person !== undefined
  )
  return {
    ...gongfengItem('mr', row, project),
    kind: 'mr',
    sourceProjectId: id(row.source_project_id),
    targetProjectId: project.id,
    sourceBranch: branchName(row.source_branch),
    targetBranch: branchName(row.target_branch),
    ...(row.source_project_id === project.id && {
      sourceCloneUrl: `${GONGFENG_SITE}/${project.path}.git`
    }),
    ...((row.work_in_progress === true || row.draft === true) && { isDraft: true }),
    ...(headSha && { headSha }),
    ...(reviewers && validReviewers?.length === reviewers.length && { reviewers: validReviewers })
  }
}

function checkUrl(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https?:\/\//i.test(value) ||
    /[\s\\]/.test(value)
  ) {
    return null
  }
  try {
    const url = new URL(value)
    return url.hostname && !url.username && !url.password && url.href.length <= 2048
      ? url.href
      : null
  } catch {
    return null
  }
}

export function gongfengCheck(value: unknown, headSha: string): GongfengCheck {
  const row = record(value)
  if (row.sha != null && fullSha(row.sha) !== headSha) {
    throw new GongfengError('identity-mismatch')
  }
  return {
    ...(isValidId(row.id) && { id: row.id }),
    name: textField(row.name ?? row.context, 1024).slice(0, 128),
    status: row.status || row.state ? textField(row.status ?? row.state, 64) : 'unknown',
    description: typeof row.description === 'string' ? row.description.slice(0, 512) : null,
    url: checkUrl(row.target_url)
  }
}
