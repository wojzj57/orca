import { assertOwnedProfileLock } from '../../orcad/instance-lock/orcad-instance-lock-hold'
import { mainProcessState as state } from '../main-process-state'
import { handleMainProcessPreflightFailure } from '../main-process-preflight-failure'
import { join } from 'node:path'
import { app } from 'electron'
import { isForkReleaseVersion } from '../../../shared/updater/fork-release-update-policy'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'

export function requiresEarlyProfileVerification(): boolean {
  return process.platform === 'win32' && app.isPackaged && isForkReleaseVersion(app.getVersion())
}

export async function prepareDesktopStartupControl(
  assertOwner?: () => Promise<void>
): Promise<boolean> {
  const { prepareStartupControl } = await import('../../orcab-recovery/data/startup-side-effects')
  return prepareStartupControl(
    {
      userDataPath: getProfileUserDataPath(),
      orcaHome: join(app.getPath('home'), '.orca'),
      expectedBuildId: app.getVersion()
    },
    assertOwner
  )
}

let deferredMoves: (() => void) | undefined
export function scheduleProfileMoveRecovery(recover: () => void): void {
  if (!requiresEarlyProfileVerification()) {
    recover()
    return
  }
  if (deferredMoves) {
    throw new Error('Profile move recovery is already scheduled.')
  }
  deferredMoves = recover
}

// Electron must register schemes synchronously, but no profile migration may precede first admission.
export async function finishProfilePreflight(): Promise<boolean> {
  if (!requiresEarlyProfileVerification()) {
    return true
  }
  const recoverProfileMoves = deferredMoves
  deferredMoves = undefined
  if (!recoverProfileMoves) {
    return false
  }
  try {
    const admission = state.profileStateAdmission
    if (!admission) {
      throw new Error('Missing profile runtime admission.')
    }
    const assertOwner = async () => {
      await assertOwnedProfileLock(getProfileUserDataPath())
      admission.assertActive()
    }
    await assertOwner()
    if (!(await prepareDesktopStartupControl(assertOwner))) {
      throw new Error(
        'Orcab could not verify recovery. Finish recovery before opening this profile.'
      )
    }
    recoverProfileMoves()
    return true
  } catch (error) {
    handleMainProcessPreflightFailure(error)
    return false
  }
}
