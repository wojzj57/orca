import type {
  CnbPerson,
  CnbPullCheck,
  CnbComment
} from '../../../shared/cnb/contracts/cnb-platform-reads'
import { isCanonicalCnbPullRequestNumber } from '../../../shared/cnb/identity/cnb-pull-request'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** CLI numbers may be numeric or decimal strings; only canonical positive decimals are accepted. */
export function canonicalNumber(value: unknown): string | null {
  const raw = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  return typeof raw === 'string' && isCanonicalCnbPullRequestNumber(raw) ? raw : null
}

export function optionalDate(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() && !Number.isNaN(Date.parse(value))
    ? value
    : undefined
}

export function optionalAuthor(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return value
  }
  if (isRecord(value)) {
    return asString(value.username ?? value.name ?? value.login) ?? undefined
  }
  return undefined
}

export function people(value: unknown): CnbPerson[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  return value.flatMap((entry) => {
    if (!isRecord(entry)) {
      return []
    }
    const login = asString(entry.username ?? entry.login)
    if (!login) {
      return []
    }
    const id = asString(entry.id) ?? login
    const name = asString(entry.nickname ?? entry.name)
    return [{ id, login, ...(name ? { name } : {}) }]
  })
}

export function labels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  return value.flatMap((entry) => {
    const name = asString(isRecord(entry) ? entry.name : entry)
    return name ? [name] : []
  })
}

function checkState(value: unknown): CnbPullCheck['state'] {
  const state = typeof value === 'string' ? value.trim().toLowerCase() : undefined
  return state === 'success' ||
    state === 'failure' ||
    state === 'pending' ||
    state === 'error' ||
    state === 'skipped' ||
    state === 'neutral'
    ? state
    : 'neutral'
}

/** CNB wraps list responses in `data.items`/`data.list` and exposes pagination alongside. */
export function itemsOf(data: unknown): unknown[] | null {
  if (Array.isArray(data)) {
    return data
  }
  if (!isRecord(data)) {
    return null
  }
  const list = data.items ?? data.list ?? data.data
  return Array.isArray(list) ? list : null
}

export function checksFrom(data: unknown): CnbPullCheck[] {
  const envelope = isRecord(data) ? data : null
  const rawItems = Array.isArray(envelope?.statuses) ? envelope.statuses : itemsOf(data)
  const aggregateSha = envelope
    ? asString(envelope.sha ?? envelope.commit_sha ?? envelope.commitSha)
    : null
  // CNB can compute PR checks against a different commit from the PR head.
  return (rawItems ?? [])
    .filter(isRecord)
    .map((item) => {
      const name = asString(item.name ?? item.context ?? item.title)
      if (!name) {
        return null
      }
      const sha = aggregateSha ?? asString(item.sha ?? item.commit_sha ?? item.commitSha)
      const url = asString(item.url ?? item.target_url ?? item.details_url)
      const description = asString(item.description)
      return {
        name,
        state: checkState(item.state ?? item.status ?? item.conclusion),
        ...(url ? { url } : {}),
        ...(sha ? { sha } : {}),
        ...(description ? { description } : {})
      } satisfies CnbPullCheck
    })
    .filter((item): item is CnbPullCheck => item !== null)
}

export function commentsFrom(data: unknown): CnbComment[] {
  return (itemsOf(data) ?? []).filter(isRecord).flatMap((item) => {
    const id = canonicalNumber(item.id) ?? asString(item.id)
    const body = asString(item.body ?? item.content)
    if (!id || !body) {
      return []
    }
    const author = optionalAuthor(item.author ?? item.user)
    const createdAt = optionalDate(item.created_at ?? item.createdAt)
    return [{ id, body, ...(author ? { author } : {}), ...(createdAt ? { createdAt } : {}) }]
  })
}
