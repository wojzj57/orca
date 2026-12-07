export const CNB_HOST = 'cnb.cool' as const

/** CNB repository identity: a fixed public host and a case-preserving, nested-org path. */
export type CnbRepository = {
  host: typeof CNB_HOST
  path: string
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) {
      return true
    }
  }
  return false
}

/** A published/decoded path segment: no dot segments, leading dash (option injection), or residual escapes. */
function isStrictSegment(segment: string): boolean {
  return (
    segment.length === 0 ||
    segment === '.' ||
    segment === '..' ||
    segment.startsWith('-') ||
    segment.includes('%') ||
    segment.includes('\\') ||
    segment.includes('\u0000') ||
    hasControlCharacter(segment)
  )
}

/** A RAW path segment, checked before any URL normalization or percent-decoding. */
function isUnsafeRawSegment(segment: string): boolean {
  return (
    segment.length === 0 ||
    segment === '.' ||
    segment === '..' ||
    segment.startsWith('-') ||
    segment.includes('\\') ||
    segment.includes('\u0000') ||
    hasControlCharacter(segment) ||
    hasSmuggledEscape(segment)
  )
}

/** Reject percent-escapes that would smuggle a separator, dot segment, or control byte past validation. */
function hasSmuggledEscape(segment: string): boolean {
  return /%(?:2e|2f|5c|00|0[0-9a-f]|1[0-9a-f]|7f)/i.test(segment)
}

/** Validate an already-decoded (published) path's segments, including wire values. */
export function validateCnbRepositoryPath(path: string): boolean {
  if (typeof path !== 'string' || !path || hasControlCharacter(path)) {
    return false
  }
  const segments = path.split('/')
  if (segments.length < 2) {
    return false
  }
  return segments.every((segment) => !isStrictSegment(segment))
}

/**
 * Validate the RAW path segments before any URL normalization, then decode each segment and
 * re-validate. Reject empty/dot/leading-dash segments, control characters, smuggled escapes,
 * and any residual `%` after decoding (double encoding). Strip exactly one trailing `.git`;
 * keep case and org nesting.
 */
export function normalizeCnbRepositoryPath(rawPath: string): string | null {
  if (typeof rawPath !== 'string') {
    return null
  }
  let path = rawPath.trim()
  if (path.startsWith('/')) {
    path = path.slice(1)
  }
  if (path.endsWith('/')) {
    path = path.slice(0, -1)
  }
  const rawSegments = path.split('/')
  if (rawSegments.length < 2 || rawSegments.some(isUnsafeRawSegment)) {
    return null
  }
  const decoded: string[] = []
  for (const raw of rawSegments) {
    let value: string
    try {
      value = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (isStrictSegment(value)) {
      return null
    }
    decoded.push(value)
  }
  // Remove one trailing `.git` from the final segment, then re-validate the published path.
  const last = decoded.length - 1
  if (decoded[last].endsWith('.git')) {
    decoded[last] = decoded[last].slice(0, -4)
  }
  const published = decoded.join('/')
  return validateCnbRepositoryPath(published) ? published : null
}

/** Re-validate a trusted-shape identifier; used for wire values and persisted PR targets. */
export function normalizeCnbRepository(value: unknown): CnbRepository | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const host = 'host' in value ? value.host : undefined
  const path = 'path' in value ? value.path : undefined
  if (host !== CNB_HOST || typeof path !== 'string' || !validateCnbRepositoryPath(path)) {
    return null
  }
  return { host: CNB_HOST, path }
}

export function cnbRepositoriesEqual(
  a: CnbRepository | null | undefined,
  b: CnbRepository | null | undefined
): boolean {
  if (!a || !b) {
    return a === b
  }
  return a.host === b.host && a.path === b.path
}

/** Parse supported HTTPS, SSH and SCP-style Git remotes into a CNB repository identity. */
export function parseCnbRepository(remoteUrl: string): CnbRepository | null {
  if (typeof remoteUrl !== 'string') {
    return null
  }
  const trimmed = remoteUrl.trim().replace(/^git\+/, '')
  let rawPath: string | null = null

  const shorthand = trimmed.match(/^cnb\.cool:(.+)$/i)
  if (shorthand) {
    rawPath = shorthand[1]
  } else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const scpLike = trimmed.match(/^(?:[^@/:]+@)?([^:\s/]+):([^\s]+)$/)
    if (scpLike && isValidCnbHost(scpLike[1])) {
      rawPath = scpLike[2]
    }
  } else {
    // URL validates protocol/host, but its `pathname` is WHATWG-normalized (dot segments
    // collapse). Keep the RAW path from the original string so segment checks run first.
    try {
      const url = new URL(trimmed)
      if (!['git:', 'http:', 'https:', 'ssh:'].includes(url.protocol.toLowerCase())) {
        return null
      }
      if (!isValidCnbHost(url.hostname)) {
        return null
      }
    } catch {
      return null
    }
    const afterScheme = trimmed.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    const slash = afterScheme.indexOf('/')
    if (slash === -1) {
      return null
    }
    const rawAfterAuthority = afterScheme.slice(slash)
    const cut = rawAfterAuthority.search(/[?#]/)
    rawPath = cut === -1 ? rawAfterAuthority : rawAfterAuthority.slice(0, cut)
  }
  if (rawPath === null) {
    return null
  }
  const path = normalizeCnbRepositoryPath(rawPath)
  return path ? { host: CNB_HOST, path } : null
}

function isValidCnbHost(host: string): boolean {
  return (
    host
      .trim()
      .toLowerCase()
      .replace(/^www\./, '') === CNB_HOST
  )
}
