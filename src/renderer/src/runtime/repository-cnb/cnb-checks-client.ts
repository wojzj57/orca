import type { Repo } from '../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { cnbPullRequestNumberFromSafeInteger } from '../../../../shared/cnb/identity/cnb-pull-request'
import type { CnbPullCheck } from '../../../../shared/cnb/contracts/cnb-platform-reads'
import type { PRCheckDetail } from '../../../../shared/github/checks/check-types'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { createRuntimeRpcAbortError } from '@/runtime/rpc/calls/abortable-runtime-environment-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { AppState } from '@/store/types'
import { cnbTargetForRepo, type CnbRepoReadTarget } from './cnb-repo-location'

const CHECKS_TIMEOUT_MS = 30_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function parseCheck(value: unknown): CnbPullCheck | null {
  if (!isRecord(value)) {
    return null
  }
  const name = asString(value.name)
  if (!name) {
    return null
  }
  const { state } = value
  const allowed: CnbPullCheck['state'][] = ['success', 'failure', 'pending', 'error', 'skipped']
  const normalized = allowed.find((candidate) => candidate === state) ?? 'neutral'
  const url = asString(value.url)
  const sha = asString(value.sha)
  const description = asString(value.description)
  return {
    name,
    state: normalized,
    ...(url ? { url } : {}),
    ...(sha ? { sha } : {}),
    ...(description ? { description } : {})
  }
}

function mapCheck(check: CnbPullCheck): PRCheckDetail {
  const inProgress = check.state === 'pending'
  const conclusion: PRCheckDetail['conclusion'] =
    check.state === 'success'
      ? 'success'
      : check.state === 'failure' || check.state === 'error'
        ? 'failure'
        : check.state === 'skipped'
          ? 'skipped'
          : check.state === 'neutral'
            ? 'neutral'
            : inProgress
              ? 'pending'
              : null
  return {
    name: check.name,
    status: inProgress ? 'in_progress' : 'completed',
    conclusion,
    url: check.url ?? null,
    ...(check.sha ? { observedHeadSha: check.sha } : {})
  }
}

export function cnbChecksTarget(
  repo: Repo,
  state: Pick<AppState, 'projects' | 'settings'>
): CnbRepoReadTarget | null {
  return cnbTargetForRepo(repo, state)
}

function callChecks(
  target: RuntimeClientTarget,
  params: Record<string, unknown>,
  signal?: AbortSignal
): Promise<unknown> {
  if (target.kind === 'environment') {
    return callRuntimeRpc<unknown>(target, 'cnb.readPullChecks', params, {
      timeoutMs: CHECKS_TIMEOUT_MS,
      signal
    })
  }
  if (signal?.aborted) {
    return Promise.reject(createRuntimeRpcAbortError())
  }
  return new Promise<unknown>((resolve, reject) => {
    let handle: { unsubscribe: () => void } | undefined
    let settled = false
    const finish = (complete: () => void): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(deadline)
      signal?.removeEventListener('abort', onAbort)
      handle?.unsubscribe()
      complete()
    }
    const onAbort = (): void => finish(() => reject(createRuntimeRpcAbortError()))
    const deadline = setTimeout(
      () =>
        finish(() =>
          reject(Object.assign(new Error('CNB checks read timed out'), { code: 'cnb_timeout' }))
        ),
      CHECKS_TIMEOUT_MS
    )
    signal?.addEventListener('abort', onAbort, { once: true })
    void window.api.runtime
      .subscribe({ method: 'cnb.readPullChecks', params }, (response) => {
        finish(() => {
          if (!response.ok) {
            reject(new RuntimeRpcCallError(response, target))
            return
          }
          resolve(response.result)
        })
      })
      .then((subscription) => {
        handle = subscription
        if (settled) {
          subscription.unsubscribe()
        }
      })
      .catch((error: unknown) => finish(() => reject(error)))
  })
}

/**
 * The CNB query takes a PR number. The caller fences results against the selected PR and head;
 * the aggregate SHA in a check is preserved even when it differs from that head.
 */
export async function fetchCnbPullChecks(args: {
  target: CnbRepoReadTarget
  prNumber: number
  signal?: AbortSignal
}): Promise<PRCheckDetail[]> {
  const { target } = args
  const number = cnbPullRequestNumberFromSafeInteger(args.prNumber)
  if (!number) {
    return []
  }
  const result = await callChecks(
    target.target,
    {
      location: target.location,
      repository: target.repository,
      ...(target.project ? { project: target.project } : {}),
      number
    },
    args.signal
  )
  const rawChecks = Array.isArray(result)
    ? result
    : isRecord(result) && Array.isArray(result.items)
      ? result.items
      : []
  return rawChecks
    .map(parseCheck)
    .filter((check): check is CnbPullCheck => check !== null)
    .map(mapCheck)
}
