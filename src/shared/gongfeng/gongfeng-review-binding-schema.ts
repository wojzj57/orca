import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isGongfengProjectPath } from './gongfeng-remote'

export const GongfengCreateIdentitySchema = lazyZodSchema(() =>
  z.object({
    projectId: z.number().int().positive(),
    projectPath: z.string().refine(isGongfengProjectPath),
    sourceProjectId: z.number().int().positive(),
    sourceBranch: z.string().min(1).max(1024),
    headSha: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
  })
)

export const StoredGongfengReviewSchema = lazyZodSchema(() =>
  z.union([
    z.number().int().positive(),
    z.object({
      iid: z.number().int().positive(),
      projectPath: z.string().refine(isGongfengProjectPath),
      projectId: z.number().int().positive().optional(),
      globalId: z.number().int().positive().optional()
    })
  ])
)
