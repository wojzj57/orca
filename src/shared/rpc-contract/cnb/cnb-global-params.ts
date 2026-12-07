import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalBoolean } from '../rpc-param-primitives'
import { normalizeCnbAccountLocation } from '../../cnb/contracts/cnb-global-account'
import { normalizeCnbRepository } from '../../cnb/identity/cnb-repository'
import { isCanonicalCnbPullRequestNumber } from '../../cnb/identity/cnb-pull-request'
import { CnbSourceProjectParam } from './cnb-params'

const AccountLocation = lazyZodSchema(() =>
  z.unknown().transform((value, ctx) => {
    const location = normalizeCnbAccountLocation(value)
    if (!location) {
      ctx.addIssue({ code: 'custom', message: 'Invalid CNB account location' })
      return z.NEVER
    }
    return location
  })
)

function wireRepository(value: unknown, ctx: z.RefinementCtx) {
  const repository = normalizeCnbRepository(value)
  if (!repository) {
    ctx.addIssue({ code: 'custom', message: 'Invalid CNB repository' })
    return z.NEVER
  }
  return repository
}

const Repository = lazyZodSchema(() =>
  z.unknown().transform((value, ctx) => wireRepository(value, ctx))
)

const PullNumber = lazyZodSchema(() =>
  z.string().refine((value) => isCanonicalCnbPullRequestNumber(value), {
    message: 'Invalid CNB pull request number'
  })
)

const FilterValues = lazyZodSchema(() =>
  z
    .array(
      z
        .string()
        .min(1)
        .max(128)
        .refine((value) => !value.includes(','))
    )
    .max(8)
)

/** cnb.getScopeStatus: no project required; the target runtime resolves its own location. */
export const CnbGetScopeStatus = lazyZodSchema(() =>
  z.strictObject({ location: AccountLocation, force: OptionalBoolean })
)

/** cnb.loginScope: streaming device authorization for an explicit scope. */
export const CnbLoginScope = lazyZodSchema(() => z.strictObject({ location: AccountLocation }))

/** cnb.readIssues: page-scoped native Tasks read with fixed repository parameters. */
export const CnbReadIssues = lazyZodSchema(() =>
  z.strictObject({
    location: AccountLocation,
    repository: Repository,
    project: CnbSourceProjectParam.optional(),
    state: z.enum(['open', 'closed', 'all']).optional(),
    page: z.number().int().min(1).max(1000).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    keyword: z.string().max(256).optional(),
    authors: FilterValues.optional(),
    assignees: FilterValues.optional(),
    labels: FilterValues.optional()
  })
)

export const CnbReadPulls = lazyZodSchema(() =>
  z.strictObject({
    location: AccountLocation,
    repository: Repository,
    project: CnbSourceProjectParam.optional(),
    state: z.enum(['open', 'closed', 'merged', 'all']).optional(),
    page: z.number().int().min(1).max(1000).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    authors: FilterValues.optional(),
    assignees: FilterValues.optional(),
    reviewers: FilterValues.optional(),
    labels: FilterValues.optional()
  })
)

export const CnbReadPull = lazyZodSchema(() =>
  z.strictObject({
    location: AccountLocation,
    repository: Repository,
    number: PullNumber,
    project: CnbSourceProjectParam.optional()
  })
)

/** PR-number-based checks read; no head SHA filter (aggregate SHA differs from PR head). */
export const CnbReadPullChecks = CnbReadPull

export const CnbReadIssue = CnbReadPull
export const CnbReadTaskComments = CnbReadPull

export const CnbUpdateTask = lazyZodSchema(() =>
  z.strictObject({
    location: AccountLocation,
    repository: Repository,
    number: PullNumber,
    project: CnbSourceProjectParam,
    itemKind: z.enum(['issue', 'review']),
    action: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('issue-state'), state: z.enum(['open', 'closed']) }),
      z.strictObject({
        kind: z.literal('assignee'),
        personId: z.string().min(1).max(128),
        remove: z.boolean()
      }),
      z.strictObject({
        kind: z.literal('reviewer'),
        personId: z.string().min(1).max(128),
        remove: z.boolean()
      })
    ])
  })
)
