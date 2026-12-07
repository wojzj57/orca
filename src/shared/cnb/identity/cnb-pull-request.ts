import { normalizeCnbRepository, type CnbRepository } from './cnb-repository'

/** PR identity is scoped to its target repository plus a canonical decimal number. */
export type CnbPullRequest = {
  repository: CnbRepository
  number: string
}

/** No leading zeros; a positive decimal string only. */
export function isCanonicalCnbPullRequestNumber(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]*$/.test(value)
}

/** Only losslessly representable numeric inputs may cross an existing number-shaped interface. */
export function cnbPullRequestNumberFromSafeInteger(value: number): string | null {
  if (!Number.isSafeInteger(value) || value <= 0) {
    return null
  }
  return String(value)
}

export function cnbPullRequestNumberToSafeInteger(value: string): number | null {
  if (!isCanonicalCnbPullRequestNumber(value)) {
    return null
  }
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && String(parsed) === value ? parsed : null
}

export function normalizeCnbPullRequest(value: unknown): CnbPullRequest | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const repository = normalizeCnbRepository('repository' in value ? value.repository : undefined)
  const number = 'number' in value ? value.number : undefined
  if (!repository || !isCanonicalCnbPullRequestNumber(number)) {
    return null
  }
  return { repository, number }
}

export function cnbPullRequestsEqual(
  a: CnbPullRequest | null | undefined,
  b: CnbPullRequest | null | undefined
): boolean {
  if (!a || !b) {
    return a === b
  }
  return (
    a.number === b.number &&
    a.repository.host === b.repository.host &&
    a.repository.path === b.repository.path
  )
}
