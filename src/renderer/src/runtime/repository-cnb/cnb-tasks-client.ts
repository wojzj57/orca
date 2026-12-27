import type { Repo } from '../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { CnbRepository } from '../../../../shared/cnb/identity/cnb-repository'
import type {
  CnbIssueSummary,
  CnbPage,
  CnbPullSummary,
  CnbReadIssuesParams,
  CnbReadPullsParams
} from '../../../../shared/cnb/contracts/cnb-platform-reads'
import { cnbIssueWebUrl, cnbPullWebUrl } from '../../../../shared/cnb/contracts/cnb-platform-reads'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { createRuntimeRpcAbortError } from '@/runtime/rpc/calls/abortable-runtime-environment-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { AppState } from '@/store/types'
import type { RpcMethodName } from '../../../../shared/rpc-contract/rpc-params-catalog.generated'
import { cnbTargetForRepo, type CnbRepoReadTarget } from './cnb-repo-location'

const TASKS_TIMEOUT_MS = 30_000

type CnbIssueState = NonNullable<CnbReadIssuesParams['state']>
type CnbPullState = NonNullable<CnbReadPullsParams['state']>

export type CnbTasksFilter =
  | { kind: 'issues'; state: CnbIssueState }
  | { kind: 'pulls'; state: CnbPullState }
export type CnbTasksKind = CnbTasksFilter['kind']

export type CnbTasksPage<T> = CnbPage<T>

/** Resolve the repository and the scope the owning runtime will use for this repo. */
export function cnbTasksTarget(
  repo: Repo,
  state: Pick<AppState, 'projects' | 'settings'>
): CnbRepoReadTarget | null {
  return cnbTargetForRepo(repo, state)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function parsePage<T>(
  value: unknown,
  parseItem: (item: Record<string, unknown>) => T | null
): CnbPage<T> {
  const raw = isRecord(value) ? value : null
  const rawItems = Array.isArray(raw?.items) ? raw.items : Array.isArray(value) ? value : []
  const items = rawItems
    .filter(isRecord)
    .map(parseItem)
    .filter((item) => item !== null)
  const total = typeof raw?.total === 'number' && Number.isFinite(raw.total) ? raw.total : undefined
  const hasMore = raw?.hasMore === true
  return { items, hasMore, ...(total !== undefined ? { total } : {}) }
}

function parseItemFields(
  item: Record<string, unknown>,
  itemUrl: (number: string) => string
): Omit<CnbIssueSummary, 'state'> | null {
  const number = asString(item.number)
  const title = asString(item.title)
  if (!number || !title) {
    return null
  }
  const updatedAt = asString(item.updatedAt)
  const author = asString(item.author)
  return {
    number,
    title,
    url: itemUrl(number),
    ...(updatedAt ? { updatedAt } : {}),
    ...(author ? { author } : {})
  }
}

function parseIssue(
  item: Record<string, unknown>,
  repository: CnbRepository
): CnbIssueSummary | null {
  const fields = parseItemFields(item, (number) => cnbIssueWebUrl(repository, number))
  return fields ? { ...fields, state: item.state === 'open' ? 'open' : 'closed' } : null
}

function parsePull(
  item: Record<string, unknown>,
  repository: CnbRepository
): CnbPullSummary | null {
  const fields = parseItemFields(item, (number) => cnbPullWebUrl(repository, number))
  if (!fields) {
    return null
  }
  const { state } = item
  const sourceBranch = asString(item.sourceBranch)
  const targetBranch = asString(item.targetBranch)
  const headSha = asString(item.headSha)
  return {
    ...fields,
    state: state === 'merged' || state === 'closed' || state === 'draft' ? state : 'open',
    ...(sourceBranch ? { sourceBranch } : {}),
    ...(targetBranch ? { targetBranch } : {}),
    ...(headSha ? { headSha } : {})
  }
}

export type CnbTaskCall<T> = {
  method: RpcMethodName
  params: Record<string, unknown>
  parse: (value: unknown) => T
}

/** Local transports use a subscription; paired runtimes use the compatibility-checked call. */
export function callCnbTask<T>(
  target: RuntimeClientTarget,
  request: CnbTaskCall<T>,
  signal?: AbortSignal
): Promise<T> {
  if (target.kind === 'environment') {
    return callRuntimeRpc<unknown>(target, request.method, request.params, {
      timeoutMs: TASKS_TIMEOUT_MS,
      signal
    }).then(request.parse)
  }
  if (signal?.aborted) {
    return Promise.reject(createRuntimeRpcAbortError())
  }
  return new Promise<T>((resolve, reject) => {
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
          reject(Object.assign(new Error('CNB tasks read timed out'), { code: 'cnb_timeout' }))
        ),
      TASKS_TIMEOUT_MS
    )
    signal?.addEventListener('abort', onAbort, { once: true })
    void window.api.runtime
      .subscribe({ method: request.method, params: request.params }, (response) => {
        finish(() => {
          if (!response.ok) {
            reject(new RuntimeRpcCallError(response, target))
            return
          }
          try {
            resolve(request.parse(response.result))
          } catch (error) {
            reject(error)
          }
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

export function readCnbIssues(
  args: CnbRepoReadTarget & {
    state: CnbIssueState
    page: number
    pageSize: number
    signal?: AbortSignal
  }
): Promise<CnbTasksPage<CnbIssueSummary>> {
  return callCnbTask(
    args.target,
    {
      method: 'cnb.readIssues',
      params: {
        location: args.location,
        repository: args.repository,
        ...(args.project ? { project: args.project } : {}),
        state: args.state,
        page: args.page,
        pageSize: args.pageSize
      },
      parse: (value) => parsePage(value, (item) => parseIssue(item, args.repository))
    },
    args.signal
  )
}

export function readCnbPulls(
  args: CnbRepoReadTarget & {
    state: CnbPullState
    page: number
    pageSize: number
    signal?: AbortSignal
  }
): Promise<CnbTasksPage<CnbPullSummary>> {
  return callCnbTask(
    args.target,
    {
      method: 'cnb.readPulls',
      params: {
        location: args.location,
        repository: args.repository,
        ...(args.project ? { project: args.project } : {}),
        state: args.state,
        page: args.page,
        pageSize: args.pageSize
      },
      parse: (value) => parsePage(value, (item) => parsePull(item, args.repository))
    },
    args.signal
  )
}

export function cnbTasksErrorCode(error: unknown): string {
  return error instanceof RuntimeRpcCallError
    ? error.code
    : isRecord(error) && typeof error.code === 'string'
      ? error.code
      : 'cnb_operation_failed'
}
