import { join } from 'node:path'
import { matchesOfficialPair, evidenceDigest, readEvidence } from './recovery-evidence.mjs'
import {
  sameInstallLocation,
  resolveReplacementSource,
  collectRegistrationProblems
} from './windows-install-registry.mjs'

export function nextOfficialRequest(state, input) {
  return (
    state?.step === 'done' &&
    state.result === 'succeeded' &&
    state.targetId === 'previousFork' &&
    input.targetId === 'official' &&
    (input.mode ?? 'run') === 'run' &&
    [input.operationId, input.session, input.token, input.confirmation].every(
      (value) => value == null
    )
  )
}

// Status/list must not probe the OS. The mutating entry separately verifies the live owner under the maintenance lease.
export async function nextOfficialProblem(state, paths, adapter, host) {
  if (state?.step !== 'done' || state.result !== 'succeeded' || state.targetId !== 'previousFork') {
    return null
  }
  const inventory = readEvidence(join(paths.recoveryRoot, 'packages', 'inventory.json'))
  const pkg = inventory?.packages?.find((p) => p.kind === 'officialBaseline')
  if (
    !state.intent?.installation ||
    ['userDataPath', 'orcaHome', 'recoveryRoot'].some(
      (key) => !sameInstallLocation(paths[key], state.paths?.[key])
    ) ||
    (host && !sameInstallLocation(paths.installDir, state.paths?.installDir)) ||
    !inventory ||
    evidenceDigest(inventory) !== state.intent.installation.after ||
    inventory.installed?.sha256 !== state.target?.sha256 ||
    inventory.installed?.version !== state.target?.version ||
    !pkg?.verified ||
    !pkg.point?.verified ||
    !pkg.point?.facts ||
    !matchesOfficialPair(paths.recoveryRoot, pkg)
  ) {
    return 'Missing or changed original package or installed version proof.'
  }
  const accepted = await adapter?.acceptedStartup?.({ paths, state })
  if (!accepted?.ok) {
    return 'Complete verified first startup of the restored Orcab version before returning to the original.'
  }
  if (host) {
    const inspected = await host.inspectRegistrations({ paths })
    const owner =
      inspected.ok && resolveReplacementSource(inspected.registrations, paths.installDir)
    if (
      !owner ||
      collectRegistrationProblems(inspected).length ||
      owner.appId !== state.target.product ||
      owner.hive !== 'HKCU' ||
      owner.displayVersion !== state.target.version ||
      !(
        await host.store.verifyInstalled({
          installDir: paths.installDir,
          version: owner.displayVersion,
          kind: 'verifiedFork'
        })
      ).ok
    ) {
      return 'The restored Orcab installation or owner has changed.'
    }
  }
  return null
}
export function entryProblem(state, adapter) {
  if (state?.unconfirmedTerminal) {
    return {
      ok: false,
      code: 'restart-check-failed',
      details: ['The committed state has changed since recovery. Reverify the original files.'],
      state
    }
  }
  if (
    state &&
    typeof adapter?.verifyRecoveryWrite === 'function' &&
    (!state.session || typeof state.session !== 'string')
  ) {
    return {
      ok: false,
      code: 'registration-unsafe',
      details: ['Recovery has no verifiable session.']
    }
  }
  return null
}
