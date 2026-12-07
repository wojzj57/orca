import type { GongfengMr, GongfengReviewReceipt } from '../../shared/gongfeng/gongfeng-contracts'
import type {
  CreateHostedReviewResult,
  HostedReviewInfo
} from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { GongfengBeforeCreateError, GongfengError } from '../gongfeng/gongfeng-error'

type Submission = {
  findExisting: () => Promise<HostedReviewInfo | null>
  readReceipt: (globalId: number) => Promise<HostedReviewInfo>
  submit: () => Promise<GongfengMr>
}

const inFlight = new Map<string, Promise<CreateHostedReviewResult>>()
type Receipt = Pick<GongfengMr, 'id' | 'iid'>
type PendingSubmission = {
  submitting: boolean
  receipt?: Receipt
  observedOpen?: Receipt
}
const awaitingConfirmation = new Map<string, PendingSubmission>()

export function gongfengSubmissionKey(
  projectId: number,
  sourceBranch: string,
  targetBranch: string
) {
  return JSON.stringify([projectId, sourceBranch, targetBranch])
}

// A read already in flight must not release a later submission for the same branches.
export function gongfengSubmissionConfirmation(
  row: GongfengMr
): (() => GongfengReviewReceipt | undefined) | undefined {
  if (row.sourceProjectId !== row.targetProjectId) {
    return undefined
  }
  const key = gongfengSubmissionKey(row.targetProjectId, row.sourceBranch, row.targetBranch)
  const pending = awaitingConfirmation.get(key)
  if (!pending) {
    return undefined
  }
  return () => {
    if (awaitingConfirmation.get(key) !== pending) {
      return
    }
    if (pending.submitting) {
      if (row.state === 'opened') {
        pending.observedOpen = { id: row.id, iid: row.iid }
      }
    } else if (pending.receipt ? matchesReceipt(pending.receipt, row) : row.state === 'opened') {
      awaitingConfirmation.delete(key)
    }
    return pending.receipt && { globalId: pending.receipt.id, iid: pending.receipt.iid }
  }
}

function matchesReceipt(a: Receipt, b: Receipt): boolean {
  return a.id === b.id && a.iid === b.iid
}

function unknownCompletion(receipt?: Receipt): CreateHostedReviewResult {
  return {
    ok: false,
    code: 'unknown_completion',
    reason: 'creation_unconfirmed',
    error: 'Gongfeng MR creation could not be confirmed. Refresh the branch review.',
    ...(receipt && { gongfengCreationReceipt: { globalId: receipt.id, iid: receipt.iid } })
  }
}

export function gongfengCreateFailure(error: unknown): CreateHostedReviewResult {
  if (error instanceof GongfengBeforeCreateError && error.code === 'invalid-input') {
    return {
      ok: false,
      code: 'validation',
      reason: 'gongfeng_fields_invalid',
      error:
        'Use a nonempty title of up to 512 characters and a description of up to 32768 characters.'
    }
  }
  if (error instanceof GongfengError && error.code === 'forbidden') {
    return {
      ok: false,
      code: 'forbidden',
      reason: 'forbidden',
      error: 'Gongfeng denied access to this project.'
    }
  }
  if (error instanceof GongfengError && error.code === 'signed-out') {
    return {
      ok: false,
      code: 'auth_required',
      reason: 'auth_required',
      error: 'Check your Gongfeng CLI login in Settings > Integrations.'
    }
  }
  return {
    ok: false,
    code: 'validation',
    reason: 'review_lookup_unavailable',
    error: 'The Gongfeng branch review could not be verified.'
  }
}

function existing(review: HostedReviewInfo): CreateHostedReviewResult {
  return {
    ok: false,
    code: 'already_exists',
    reason: 'existing_review',
    error: 'This Gongfeng MR already exists.',
    existingReview: { number: review.number, url: review.url, gongfeng: review.gongfeng }
  }
}

function confirmsSubmission(key: string, receipt: Receipt | undefined, review: HostedReviewInfo) {
  const identity = review.gongfeng
  return (
    identity &&
    review.baseRefName &&
    identity.iid === review.number &&
    identity.projectId === identity.sourceProjectId &&
    gongfengSubmissionKey(identity.projectId, identity.sourceBranch, review.baseRefName) === key &&
    (receipt
      ? identity.globalId === receipt.id && identity.iid === receipt.iid
      : review.state === 'open')
  )
}

export async function readExactGongfengReceipt(
  key: string,
  receipt: Receipt,
  read: Submission['readReceipt']
) {
  const observed = await read(receipt.id)
  if (!confirmsSubmission(key, receipt, observed)) {
    throw new GongfengError('identity-mismatch')
  }
  return observed
}

export function reconcileKnownGongfengReceipt(key: string, read: Submission['readReceipt']) {
  const pending = awaitingConfirmation.get(key)
  if (!pending?.receipt) {
    return undefined
  }
  return readExactGongfengReceipt(key, pending.receipt, read).then((review) => {
    if (awaitingConfirmation.get(key) === pending) {
      awaitingConfirmation.delete(key)
    }
    return review
  })
}

async function reconcilePending(key: string, pending: PendingSubmission, operations: Submission) {
  const observed = await (
    reconcileKnownGongfengReceipt(key, operations.readReceipt) ?? operations.findExisting()
  ).catch(() => null)
  if (!observed || !confirmsSubmission(key, pending.receipt, observed)) {
    return unknownCompletion()
  }
  if (awaitingConfirmation.get(key) === pending) {
    awaitingConfirmation.delete(key)
  }
  return existing(observed)
}

async function submitOnce(key: string, operations: Submission): Promise<CreateHostedReviewResult> {
  const pending = awaitingConfirmation.get(key)
  if (pending) {
    return reconcilePending(key, pending, operations)
  }
  const prior = await operations.findExisting()
  if (prior) {
    return existing(prior)
  }
  const attempt: PendingSubmission = { submitting: true }
  awaitingConfirmation.set(key, attempt)
  let receipt: GongfengMr | undefined
  try {
    receipt = await operations.submit()
  } catch (error) {
    if (
      error instanceof GongfengBeforeCreateError ||
      (error instanceof GongfengError &&
        (error.code === 'forbidden' || error.code === 'signed-out'))
    ) {
      awaitingConfirmation.delete(key)
      return gongfengCreateFailure(error)
    }
  }
  // The CLI has no idempotency key. After dispatch only an exact read can confirm completion.
  attempt.submitting = false
  attempt.receipt = receipt && { id: receipt.id, iid: receipt.iid }
  if (attempt.observedOpen && (!receipt || matchesReceipt(attempt.observedOpen, receipt))) {
    awaitingConfirmation.delete(key)
  }
  const confirmed = await operations.findExisting().catch(() => null)
  if (!confirmed || !confirmsSubmission(key, attempt.receipt, confirmed)) {
    return unknownCompletion(attempt.receipt)
  }
  awaitingConfirmation.delete(key)
  if (!receipt) {
    return existing(confirmed)
  }
  return { ok: true, number: confirmed.number, url: confirmed.url, gongfeng: confirmed.gongfeng }
}

export function submitGongfengReview(
  key: string,
  operations: Submission
): Promise<CreateHostedReviewResult> {
  const current = inFlight.get(key)
  if (current) {
    return current
      .then(async (result) => {
        if (
          !result.ok &&
          result.code !== 'already_exists' &&
          result.code !== 'unknown_completion'
        ) {
          return result
        }
        // A joined request still proves the link under its own execution identity.
        const known = result.ok
          ? result.gongfeng
          : (result.gongfengCreationReceipt ?? result.existingReview?.gongfeng)
        if (known) {
          const receipt = { id: known.globalId, iid: known.iid }
          const review = await readExactGongfengReceipt(key, receipt, operations.readReceipt).catch(
            () => null
          )
          return review ? existing(review) : unknownCompletion()
        }
        const review = await operations.findExisting()
        if (review) {
          return existing(review)
        }
        return !result.ok && result.code === 'unknown_completion'
          ? result
          : gongfengCreateFailure(new GongfengError('identity-mismatch'))
      })
      .catch(gongfengCreateFailure)
  }
  const request = submitOnce(key, operations)
    .catch(gongfengCreateFailure)
    .finally(() => inFlight.delete(key))
  inFlight.set(key, request)
  return request
}
