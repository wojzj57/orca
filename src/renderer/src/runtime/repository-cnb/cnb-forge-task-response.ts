import { z } from 'zod'
import type {
  CnbComment,
  CnbIssueDetail,
  CnbIssueSummary,
  CnbPage,
  CnbPullCheck,
  CnbPullDetail,
  CnbPullSummary
} from '../../../../shared/cnb/contracts/cnb-platform-reads'
import { CNB_HOST, validateCnbRepositoryPath } from '../../../../shared/cnb/identity/cnb-repository'

const Person = () => z.object({ id: z.string(), login: z.string(), name: z.string().optional() })
const Repository = () =>
  z.object({
    host: z.literal(CNB_HOST),
    path: z.string().refine(validateCnbRepositoryPath)
  })
const TaskFields = () => ({
  number: z.string(),
  title: z.string(),
  url: z.string(),
  updatedAt: z.string().optional(),
  author: z.string().optional(),
  assignees: z.array(Person()).optional(),
  labels: z.array(z.string()).optional()
})
const Issue = () => z.object({ ...TaskFields(), state: z.enum(['open', 'closed']) })
const Pull = () =>
  z.object({
    ...TaskFields(),
    state: z.enum(['open', 'merged', 'closed', 'draft']),
    sourceBranch: z.string().optional(),
    sourceRepository: Repository().optional(),
    targetBranch: z.string().optional(),
    headSha: z.string().optional(),
    reviewers: z.array(Person()).optional(),
    mergeableState: z.string().optional(),
    blockedOn: z.string().optional()
  })
const Comment = () =>
  z.object({
    id: z.string(),
    body: z.string(),
    author: z.string().optional(),
    createdAt: z.string().optional()
  })
const Check = () =>
  z.object({
    name: z.string(),
    state: z.enum(['success', 'failure', 'pending', 'error', 'skipped', 'neutral']),
    url: z.string().optional(),
    sha: z.string().optional(),
    description: z.string().optional()
  })

export function parseCnbPull(value: unknown): CnbPullSummary {
  return Pull().parse(value)
}

export function parseCnbTaskPage(
  value: unknown,
  kind: 'issue' | 'review'
): CnbPage<CnbIssueSummary | CnbPullSummary> {
  const schema = z.object({
    items: z.array(kind === 'issue' ? Issue() : Pull()),
    hasMore: z.boolean(),
    total: z.number().optional()
  })
  return schema.parse(value)
}

export function parseCnbTaskDetail(
  value: unknown,
  kind: 'issue' | 'review'
): CnbIssueDetail | CnbPullDetail {
  return (
    kind === 'issue'
      ? Issue().extend({ body: z.string().optional() })
      : Pull().extend({ body: z.string().optional() })
  ).parse(value)
}

export function parseCnbTaskComments(value: unknown): CnbComment[] {
  return z.array(Comment()).parse(value)
}

export function parseCnbTaskChecks(value: unknown): CnbPullCheck[] {
  return z.array(Check()).parse(value)
}
