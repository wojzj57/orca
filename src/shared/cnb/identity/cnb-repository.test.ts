import { describe, expect, it } from 'vitest'
import {
  parseCnbRepository,
  normalizeCnbRepositoryPath,
  normalizeCnbRepository
} from './cnb-repository'

// One invariant: a CNB repository identity accepts only a validated, case-preserving
// nested path from a supported remote, and rejects any segment that could traverse,
// be normalized away, or smuggle a separator past validation.
describe('parseCnbRepository', () => {
  it('parses HTTPS, SSH and SCP remotes into one identity with one trailing .git removed', () => {
    const expected = { host: 'cnb.cool', path: 'Nested/Team/MyRepo' }
    expect(parseCnbRepository('https://cnb.cool/Nested/Team/MyRepo.git')).toEqual(expected)
    expect(parseCnbRepository('ssh://git@cnb.cool/Nested/Team/MyRepo')).toEqual(expected)
    expect(parseCnbRepository('git@cnb.cool:Nested/Team/MyRepo.git')).toEqual(expected)
    expect(parseCnbRepository('cnb.cool:Nested/Team/MyRepo')).toEqual(expected)
  })

  it('rejects traversal, dot segments, control characters, and escaped separators', () => {
    expect(normalizeCnbRepositoryPath('org/../repo')).toBeNull()
    expect(normalizeCnbRepositoryPath('org/./repo')).toBeNull()
    expect(normalizeCnbRepositoryPath('org//repo')).toBeNull()
    expect(normalizeCnbRepositoryPath('org/repo/')).not.toBeNull()
    expect(normalizeCnbRepositoryPath('org/a\u0000b')).toBeNull()
    expect(normalizeCnbRepositoryPath('org/repo%2f..')).toBeNull()
    expect(normalizeCnbRepositoryPath('org/repo%2E%2E')).toBeNull()
    expect(normalizeCnbRepositoryPath('single')).toBeNull()
    // Stripping the only repo segment's `.git` leaves an empty segment: reject, never publish `org/`.
    expect(normalizeCnbRepositoryPath('org/.git')).toBeNull()
    expect(normalizeCnbRepositoryPath('org/repo.git')).toBe('org/repo')
    expect(parseCnbRepository('https://github.com/owner/repo')).toBeNull()
    expect(parseCnbRepository('https://cnb.cool.evil.com/org/repo')).toBeNull()
  })

  it('rejects WHATWG-normalized dot segments, double encoding, and leading-dash option injection', () => {
    // new URL() would collapse these to team/repo and org/team/repo; validate the RAW path.
    expect(parseCnbRepository('https://cnb.cool/org/../team/repo')).toBeNull()
    expect(parseCnbRepository('https://cnb.cool/org/./team/repo')).toBeNull()
    expect(parseCnbRepository('https://cnb.cool/%2e%2e/team/repo')).toBeNull()
    expect(parseCnbRepository('https://cnb.cool/org/repo%252f..')).toBeNull()
    expect(parseCnbRepository('https://cnb.cool/-x/y')).toBeNull()
    // Wire values must pass the same strict validation (they reach the --repo argv).
    expect(normalizeCnbRepository({ host: 'cnb.cool', path: '-x/y' })).toBeNull()
    expect(normalizeCnbRepository({ host: 'cnb.cool', path: 'org/repo%2f..' })).toBeNull()
    expect(normalizeCnbRepository({ host: 'cnb.cool', path: 'org/repo' })).toEqual({
      host: 'cnb.cool',
      path: 'org/repo'
    })
  })
})
