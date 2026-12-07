import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { RepoSelector } from './gitlab-params'

const GongfengScopeParam = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('native') }).strict(),
    z.object({ kind: z.literal('wsl'), distro: z.string().min(1).max(256) }).strict()
  ])
)

export const GongfengStatusParams = lazyZodSchema(() =>
  z
    .object({
      scope: GongfengScopeParam
    })
    .strict()
)

export const GongfengAccountScopeParams = lazyZodSchema(() =>
  z
    .object({
      repo: RepoSelector.shape.repo.optional(),
      scope: GongfengScopeParam.optional(),
      worktreeId: z.string().min(1).max(1024).optional(),
      wakeWslDistro: z.boolean().optional()
    })
    .strict()
    .refine((params) => params.repo !== undefined || params.scope !== undefined, {
      message: 'Missing repo or account scope'
    })
    .refine((params) => params.worktreeId === undefined || params.repo !== undefined, {
      message: 'Worktree account scope requires a repo'
    })
)

export const GongfengProjectParams = lazyZodSchema(() =>
  RepoSelector.extend({ wakeWslDistro: z.boolean().optional() }).strict()
)

export const GongfengItemsParams = lazyZodSchema(() =>
  GongfengProjectParams.extend({
    kind: z.enum(['issue', 'mr']),
    state: z.enum(['opened', 'closed', 'merged', 'all']),
    page: z.number().int().min(1).max(1000),
    perPage: z.number().int().min(1).max(100)
  }).strict()
)

export const GongfengChecksParams = lazyZodSchema(() =>
  GongfengProjectParams.extend({
    projectId: z.number().int().positive(),
    globalId: z.number().int().positive(),
    iid: z.number().int().positive(),
    sourceProjectId: z.number().int().positive(),
    sourceBranch: z.string().min(1).max(1024)
  }).strict()
)

const GongfengTaskIdentity = lazyZodSchema(() =>
  z
    .object({
      kind: z.enum(['issue', 'mr']),
      projectId: z.number().int().positive(),
      id: z.number().int().positive(),
      iid: z.number().int().positive(),
      sourceProjectId: z.number().int().positive().optional(),
      sourceBranch: z.string().min(1).max(1024).optional(),
      headSha: z
        .string()
        .regex(/^(?:[\da-f]{40}|[\da-f]{64})$/i)
        .optional()
    })
    .strict()
)

export const GongfengTaskDetailParams = lazyZodSchema(() =>
  GongfengProjectParams.extend({
    identity: GongfengTaskIdentity,
    includeComments: z.boolean().optional(),
    includeSource: z.boolean().optional()
  }).strict()
)

export const GongfengTaskPeopleParams = lazyZodSchema(() =>
  GongfengProjectParams.extend({
    identity: GongfengTaskIdentity,
    query: z.string().trim().min(1).max(128)
  }).strict()
)

export const GongfengTaskUpdateParams = lazyZodSchema(() =>
  GongfengTaskDetailParams.extend({
    action: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('issue-state'), state: z.enum(['opened', 'closed']) }).strict(),
      z.object({ kind: z.literal('assignee'), personId: z.number().int().positive() }).strict(),
      z
        .object({
          kind: z.literal('reviewer'),
          personId: z.number().int().positive(),
          remove: z.boolean()
        })
        .strict()
    ])
  }).strict()
)
