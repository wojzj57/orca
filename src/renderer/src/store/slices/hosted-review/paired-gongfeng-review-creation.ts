import {
  GONGFENG_BOUND_REVIEW_CAPABILITY,
  sameGongfengCreateIdentity,
  type GongfengCreateIdentity
} from '../../../../../shared/gongfeng/gongfeng-review-binding'
import type { GongfengReviewReceipt } from '../../../../../shared/gongfeng/gongfeng-contracts'
import { RUNTIME_IDLE_STOPPED_ERROR_CODE } from '../../../../../shared/remote-runtime/orcad-lifecycle/orcad-idle-stop-signal'
import { RUNTIME_RPC_QUEUE_OVERLOAD_CODE } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-call-queue'
import type {
  CreateHostedReviewResult,
  HostedReviewSummary
} from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { normalizeHostedReviewBaseRef } from '../../../../../shared/source-control/hosted-review/hosted-review-refs'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  RuntimeConnectionChangedBeforeSendError,
  RuntimeRpcCallError
} from '@/runtime/rpc/calls/runtime-rpc-result'
import { runtimeEnvironmentCapabilityProof } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { isRuntimeEnvironmentPairingChangedError } from '@/runtime/rpc/environment-revisions/runtime-environment-pairing-refresh'
import { getRuntimeEnvironmentRegistration } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { translate } from '@/i18n/i18n'
import { hostedReviewHostUpdateMessage } from '@/i18n/hosted-review-localized-copy'
import { alreadyExists, unconfirmedCreation } from './gongfeng-creation-receipt'
import { latestLookupGeneration } from './refresh/lookup-generation-sequence'
import { gongfengFormHostChanged, type GongfengFormOwner } from './gongfeng-form-owner'

import {
  confirmCreation,
  matchesCreatedReview,
  matchesReceipt,
  type GongfengCreationObservation,
  type Target,
  type Params,
  type Execution
} from './paired-gongfeng-review-readback'
type CreationRead = {
  environmentId: string
  execution: Partial<Execution>
  repo: string
  branch: string
  generation: number
  observation: GongfengCreationObservation
}

function refusedBeforeDispatch(error: unknown): boolean {
  return (
    error instanceof RuntimeConnectionChangedBeforeSendError ||
    isRuntimeEnvironmentPairingChangedError(error) ||
    (error instanceof RuntimeRpcCallError &&
      [
        'invalid_argument',
        'method_not_found',
        'forbidden',
        'runtime_environment_changed',
        RUNTIME_IDLE_STOPPED_ERROR_CODE,
        RUNTIME_RPC_QUEUE_OVERLOAD_CODE
      ].includes(error.code))
  )
}

export function createPairedGongfengReview() {
  type Attempt = {
    owner: GongfengFormOwner
    registration: ReturnType<typeof getRuntimeEnvironmentRegistration>
    identity: GongfengCreateIdentity
    read: () => Promise<CreateHostedReviewResult>
    observe: (read: CreationRead) => void
  }
  const pending = new Map<string, Attempt>()
  function observeRead(read: CreationRead) {
    for (const attempt of pending.values()) {
      attempt.observe(read)
    }
  }
  async function create(
    target: Target,
    params: Params,
    owner: GongfengFormOwner | undefined,
    currentScope: () => string | null | undefined
  ): Promise<CreateHostedReviewResult> {
    const expected = params.expectedGongfeng
    const head = params.head?.replace(/^refs\/heads\//, '')
    if (!expected || !head) {
      return {
        ok: false,
        code: 'validation',
        reason: 'branch_status_unverified',
        error: translate(
          'sourceControl.gongfengReview04.refreshBeforeCreate',
          'Refresh the Gongfeng branch and project before creating the merge request.'
        )
      }
    }
    const baseBranch = normalizeHostedReviewBaseRef(params.base)
    const key = JSON.stringify([
      target.environmentId,
      expected.projectId,
      expected.projectPath,
      expected.sourceProjectId,
      expected.sourceBranch,
      baseBranch
    ])
    const prior = pending.get(key)
    if (!owner || owner.environmentId !== target.environmentId) {
      return gongfengFormHostChanged()
    }
    const registration = getRuntimeEnvironmentRegistration(target.environmentId)
    const originalForm = () => currentScope() === owner.scope
    if (prior) {
      if (
        !originalForm() ||
        prior.registration !== registration ||
        prior.owner.runtimeId !== owner.runtimeId ||
        prior.owner.pairingRevision !== owner.pairingRevision ||
        !sameGongfengCreateIdentity(prior.identity, expected)
      ) {
        return unconfirmedCreation()
      }
      return prior.read()
    }
    if (!originalForm()) {
      return gongfengFormHostChanged()
    }
    const originalHost = () =>
      getRuntimeEnvironmentRegistration(target.environmentId) === registration
    let dispatched: { execution: Execution; readsBeforeSend: number } | undefined
    let observed: HostedReviewSummary | undefined
    let receipt: GongfengReviewReceipt | undefined
    let recovering = false
    const attempt: Attempt = {
      owner,
      registration,
      identity: expected,
      read: () => flight,
      observe(read) {
        const observation = read.observation
        if (
          !dispatched ||
          read.generation <= dispatched.readsBeforeSend ||
          read.environmentId !== target.environmentId ||
          !registration ||
          !originalHost() ||
          read.execution.expectedEnvironmentRuntimeId !==
            dispatched.execution.expectedEnvironmentRuntimeId ||
          read.execution.expectedEnvironmentPairingRevision !==
            dispatched.execution.expectedEnvironmentPairingRevision ||
          read.repo !== params.repo ||
          read.branch.replace(/^refs\/heads\//, '') !== head ||
          observation.baseBranch !== baseBranch ||
          !matchesCreatedReview(observation.review, expected)
        ) {
          return
        }
        receipt ??= observation.receipt
        if (
          receipt
            ? !matchesReceipt(receipt, observation.review)
            : observation.headSha !== expected.headSha
        ) {
          if (observed && receipt && !matchesReceipt(receipt, observed)) {
            observed = undefined
          }
          return
        }
        observed = observation.review
        if (recovering) {
          pending.delete(key)
        }
      }
    }
    const submit = async (): Promise<CreateHostedReviewResult> => {
      const proof = await runtimeEnvironmentCapabilityProof(
        target.environmentId,
        GONGFENG_BOUND_REVIEW_CAPABILITY
      )
      if (
        !originalForm() ||
        proof.runtimeId !== owner.runtimeId ||
        proof.pairingRevision !== owner.pairingRevision
      ) {
        return gongfengFormHostChanged()
      }
      if (!proof.supported) {
        return {
          ok: false,
          code: 'validation',
          error: hostedReviewHostUpdateMessage()
        }
      }
      const execution = {
        expectedEnvironmentRuntimeId: owner.runtimeId,
        expectedEnvironmentPairingRevision: owner.pairingRevision
      }
      try {
        const result = await callRuntimeRpc<CreateHostedReviewResult>(
          target,
          'hostedReview.create',
          params,
          {
            timeoutMs: 60_000,
            ...execution,
            beforeSend: () => {
              if (!originalForm()) {
                throw new RuntimeConnectionChangedBeforeSendError(gongfengFormHostChanged().error)
              }
              dispatched = { execution, readsBeforeSend: latestLookupGeneration() }
            }
          }
        )
        if (originalHost() && (result.ok || result.code !== 'unknown_completion')) {
          return result
        }
        if (originalHost() && !result.ok && result.gongfengCreationReceipt) {
          receipt = result.gongfengCreationReceipt
          if (observed && !matchesReceipt(receipt, observed)) {
            observed = undefined
          }
        }
      } catch (error) {
        if (
          error instanceof RuntimeConnectionChangedBeforeSendError ||
          isRuntimeEnvironmentPairingChangedError(error) ||
          (error instanceof RuntimeRpcCallError && error.code === 'runtime_environment_changed')
        ) {
          return gongfengFormHostChanged()
        }
        if (!dispatched || refusedBeforeDispatch(error)) {
          throw error
        }
      }
      const confirm = async () => {
        if (!originalHost()) {
          return unconfirmedCreation()
        }
        const lookup = observed
          ? undefined
          : await confirmCreation(target, params, expected, execution, receipt)
        if (!originalHost()) {
          return unconfirmedCreation()
        }
        const result = observed ? alreadyExists(observed) : (lookup ?? unconfirmedCreation())
        if (
          receipt &&
          !result.ok &&
          result.existingReview &&
          !matchesReceipt(receipt, result.existingReview)
        ) {
          return unconfirmedCreation()
        }
        if (pending.get(key) === attempt && (result.ok || result.code !== 'unknown_completion')) {
          pending.delete(key)
        }
        return result
      }
      recovering = true
      attempt.read = confirm
      return confirm()
    }
    const flight = submit()
    pending.set(key, attempt)
    try {
      return await flight
    } catch (error) {
      if (isRuntimeEnvironmentPairingChangedError(error)) {
        return gongfengFormHostChanged()
      }
      throw error
    } finally {
      if (!recovering && pending.get(key) === attempt) {
        pending.delete(key)
      }
    }
  }
  return { create, observeRead }
}
