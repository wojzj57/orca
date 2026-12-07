import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalBoolean } from '../rpc-param-primitives'
import {
  normalizeCnbCliLocation,
  normalizeCnbSourceProjectWire
} from '../../cnb/contracts/cnb-cli-contract'

function wireSourceProject(value: unknown, ctx: z.RefinementCtx) {
  const project = normalizeCnbSourceProjectWire(value)
  if (!project) {
    ctx.addIssue({ code: 'custom', message: 'Invalid CNB source project' })
    return z.NEVER
  }
  return project
}

export const CnbSourceProjectParam = lazyZodSchema(() =>
  z.unknown().transform((value, ctx) => wireSourceProject(value, ctx))
)

export const CnbGetRepositorySession = lazyZodSchema(() =>
  z.strictObject({ project: CnbSourceProjectParam, force: OptionalBoolean })
)

export const CnbReadRepository = lazyZodSchema(() =>
  z.strictObject({ project: CnbSourceProjectParam })
)

/** `cnb.getCliStatus`: the client owns routing; the endpoint validates its own location. */
export const CnbGetCliStatus = lazyZodSchema(() =>
  z.object({
    location: z.unknown().transform((value, ctx) => {
      const location = normalizeCnbCliLocation(value)
      if (!location) {
        ctx.addIssue({ code: 'custom', message: 'Invalid CNB CLI location' })
        return z.NEVER
      }
      return location
    }),
    force: OptionalBoolean
  })
)
