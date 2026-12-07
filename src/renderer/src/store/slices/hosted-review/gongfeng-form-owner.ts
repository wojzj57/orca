import type {
  HostedReviewCreationEligibility,
  CreateHostedReviewResult
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { translate } from '@/i18n/i18n'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'

export type GongfengFormOwner = {
  environmentId: string
  scope: string
  runtimeId: string
  pairingRevision: number
}

export type RendererReviewEligibility = HostedReviewCreationEligibility & {
  gongfengFormOwner?: GongfengFormOwner
}

export function gongfengFormOwner(
  environmentId: string,
  scope: string | null | undefined,
  execution?: { expectedEnvironmentRuntimeId?: string; expectedEnvironmentPairingRevision?: number }
): GongfengFormOwner | undefined {
  const revision = execution?.expectedEnvironmentPairingRevision
  if (
    !scope ||
    !execution?.expectedEnvironmentRuntimeId ||
    revision === undefined ||
    revision !== getRuntimeEnvironmentRevision(environmentId)
  ) {
    return undefined
  }
  return {
    environmentId,
    scope,
    runtimeId: execution.expectedEnvironmentRuntimeId,
    pairingRevision: revision
  }
}

export function gongfengFormHostChanged(): Extract<CreateHostedReviewResult, { ok: false }> {
  return {
    ok: false,
    code: 'validation',
    error: translate(
      'sourceControl.gongfengReview04.formHostChanged',
      'The repository host changed. Refresh the form and confirm the host before creating the MR.'
    )
  }
}
