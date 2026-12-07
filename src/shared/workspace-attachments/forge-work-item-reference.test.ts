import { describe, expect, it } from 'vitest'
import {
  getWorkspaceReferenceIdentity,
  parseWorkspaceReferenceUrl
} from './workspace-reference-identity'
import { normalizeWorkspaceLinkedItem } from './workspace-linked-item'

describe('forge work item reference identity', () => {
  it('keeps nested project and provider identity across canonical issue and review links', () => {
    const cnb = parseWorkspaceReferenceUrl('https://cnb.cool/team/nested/repo/-/pulls/25')
    const gongfeng = parseWorkspaceReferenceUrl(
      'https://git.woa.com/team/nested/repo/merge_requests/25'
    )
    expect(cnb).toEqual({
      provider: 'cnb',
      type: 'pr',
      number: 25,
      url: 'https://cnb.cool/team/nested/repo/-/pulls/25'
    })
    expect(gongfeng).toEqual({
      provider: 'gongfeng',
      type: 'mr',
      number: 25,
      url: 'https://git.woa.com/team/nested/repo/merge_requests/25'
    })
    expect(getWorkspaceReferenceIdentity(cnb)).not.toBe(getWorkspaceReferenceIdentity(gongfeng))
    expect(() =>
      parseWorkspaceReferenceUrl('https://cnb.cool/team/nested/repo/-/pulls/25', 'gongfeng')
    ).toThrow('does not match its provider')
  })

  it('preserves only representable provider review links', () => {
    const link = {
      provider: 'cnb',
      type: 'pr',
      number: 25,
      title: 'Review',
      url: 'https://cnb.cool/team/nested/repo/-/pulls/25'
    }
    expect(normalizeWorkspaceLinkedItem(link)).toEqual(link)
    expect(normalizeWorkspaceLinkedItem({ ...link, type: 'mr' })).toBeNull()
    expect(
      normalizeWorkspaceLinkedItem({ ...link, number: Number.MAX_SAFE_INTEGER + 1 })
    ).toBeNull()
  })
})
