import { describe, expect, it } from 'vitest'
import { compareVersions } from '../../main/updater/releases/updater-fallback'
import {
  FORK_RELEASE_REPOSITORY,
  compareForkBVersions,
  getForkReleaseUrl,
  isForkBVersion,
  parseForkBVersion
} from './fork-release-update-policy'

describe('fork official-release numeric ordering', () => {
  it('ranks b10 above b9 while semver ranks it below', () => {
    expect(compareVersions('1.4.313-b10', '1.4.313-b9')).toBe(-1)
    expect(compareForkBVersions('1.4.313-b9', '1.4.313-b10')).toBe(-1)
    expect(compareForkBVersions('1.4.313-b10', '1.4.313-b9')).toBe(1)
    expect(compareForkBVersions('1.4.313-b10', '1.4.313-b10')).toBe(0)
  })

  it('orders public versions by core then b number, never across lanes', () => {
    expect(compareForkBVersions('1.4.313-b99', '1.4.314-b1')).toBe(-1)
    expect(compareForkBVersions('1.4.314-b1', '1.4.313-b99')).toBe(1)
    expect(compareForkBVersions('1.4.313-a9', '1.4.313-b10')).toBeNull()
    expect(compareForkBVersions('1.4.313', '1.4.313-b1')).toBeNull()
  })

  it('keeps the manual-release gate for a-series and official versions', () => {
    expect(parseForkBVersion('1.4.313-b10')).toEqual({
      baseVersion: '1.4.313',
      number: 10,
      tag: 'v1.4.313-b10'
    })
    expect(isForkBVersion('1.4.313-a10')).toBe(false)
    expect(isForkBVersion('1.4.313-b0')).toBe(false)
  })

  it('only links to the exact fork release tag', () => {
    expect(FORK_RELEASE_REPOSITORY).toBe('wojzj57/orca')
    expect(getForkReleaseUrl('v1.4.313-b10')).toBe(
      'https://github.com/wojzj57/orca/releases/tag/v1.4.313-b10'
    )
  })
})
