import { describe, expect, it } from 'vitest'
import {
  arePublicUpdatesDisabled,
  forkReleaseAppId,
  isForkReleaseVersion
} from '../../../src/shared/updater/fork-release-update-policy'

describe('fork release update isolation', () => {
  it('disables public updates for a and b versions only', () => {
    expect(isForkReleaseVersion('1.4.313-a1')).toBe(true)
    expect(isForkReleaseVersion('1.4.313-b10')).toBe(true)
    expect(isForkReleaseVersion('1.4.313')).toBe(false)
    expect(isForkReleaseVersion('1.4.313-rc.1')).toBe(false)
    expect(isForkReleaseVersion('1.4.313-hourly.1')).toBe(false)
    expect(arePublicUpdatesDisabled('1.4.313-a1')).toBe(true)
    expect(arePublicUpdatesDisabled('1.4.214')).toBe(false)
  })
  it('isolates the packaged app id only for fork builds', () => {
    expect(forkReleaseAppId({ ORCA_FORK_RELEASE: '1' })).toBe('com.wojzj57.orca')
    expect(forkReleaseAppId({})).toBe('com.stablyai.orca')
  })
})
