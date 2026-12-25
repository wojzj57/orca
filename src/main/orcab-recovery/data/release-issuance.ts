import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { createRecoveryAdapter } from './index'
import { collectOfflineReplayEvidence, replayEvidencePath } from './replay-evidence'
import { readAuthoritativeLayout } from './authoritative-layout'
import { readStartupSuspension, SENTINEL_PROTOCOL_V1 } from './startup-suspension'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import type { RecoveryFs, Result, Refused } from './types'

export const RELEASE_LAYOUT = 'orcab-release-v1'

export type ReleaseIssuanceInput = {
  /** Real product userData root, distinct from the recovery root. */
  userDataPath: string
  /** Independent recovery root outside main program, user data and update cache. */
  recoveryRoot: string
  orcaHome: string
  fs?: RecoveryFs
  /** Post-startup business checks passed (verifyAfterRestart verdict). */
  businessChecksPassed: boolean
  now?: number
}

export type ReleaseArtifacts = {
  evidencePath: string
  releasePath: string
  token: string
  evidenceDigest: string
}

export type ReleaseIssuance = Result<ReleaseArtifacts>

function refuse(reason: Refused['reason'], detail: string): Refused {
  return { ok: false, reason, detail }
}

/** Formal installer-facing API: evidence and explicit release are written only by this entry. */
export async function issueVerifiedRelease(input: ReleaseIssuanceInput): Promise<ReleaseIssuance> {
  const fs = input.fs ?? createRecoveryAdapter().fs
  const state = await readStartupSuspension(fs, input.recoveryRoot)
  if (!state.active || !state.declaredSupport || state.token === null) {
    return refuse('unsupported_suspension_semantics', 'no declared-support suspension to release')
  }
  if (!input.businessChecksPassed) {
    return refuse('restart_permission_required', 'post-startup business checks did not pass')
  }
  const layout = await readAuthoritativeLayout({
    userDataPath: input.userDataPath,
    recoveryRoot: input.recoveryRoot,
    orcaHome: input.orcaHome,
    fs
  })
  if (layout.errors.length > 0) {
    return refuse('unresolved_layout', layout.errors.join('; '))
  }
  const evidence = await collectOfflineReplayEvidence(layout, fs, input.now ?? Date.now())
  if (!evidence.noPendingReplay) {
    return refuse(
      'pending_replay_risk',
      evidence.facts
        .filter((fact) => fact.pending)
        .map((fact) => fact.detail)
        .join('; ')
    )
  }
  const evidencePath = replayEvidencePath(input.recoveryRoot)
  const releasePath = `${input.recoveryRoot}/orcab-suspension-release.json`
  try {
    await fs.replace(evidencePath, Buffer.from(JSON.stringify(evidence)))
    await fs.writeNew(
      releasePath,
      Buffer.from(
        JSON.stringify({
          layout: RELEASE_LAYOUT,
          token: state.token,
          explicit: true,
          declaredProtocol: 'sentinel-v1',
          declaredBuildId: SENTINEL_PROTOCOL_V1,
          evidenceDigest: evidence.digest,
          issuedAt: input.now ?? Date.now()
        })
      )
    )
  } catch (error) {
    return refuse('io_error', String(error))
  }
  return {
    ok: true,
    evidencePath,
    releasePath,
    token: state.token,
    evidenceDigest: evidence.digest
  }
}

/** Re-verify a formally issued release against current durable state. */
export async function verifyIssuedRelease(input: {
  userDataPath?: string
  recoveryRoot?: string
  orcaHome?: string
  fs?: RecoveryFs
}): Promise<Result<{ digest: string }>> {
  const recoveryRoot = input.recoveryRoot ?? getCanonicalUserDataPath()
  const userDataPath = input.userDataPath ?? getCanonicalUserDataPath()
  const fs = input.fs ?? createRecoveryAdapter().fs
  const state = await readStartupSuspension(fs, recoveryRoot)
  let release: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(await fs.readFile(`${recoveryRoot}/orcab-suspension-release.json`)).toString(
        'utf8'
      )
    )
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('layout' in parsed) ||
      parsed.layout !== RELEASE_LAYOUT
    ) {
      return refuse('confirmation_required', 'release artifact is not a formal issuance')
    }
    release = parsed
  } catch (error) {
    return refuse('confirmation_required', `release artifact unreadable: ${String(error)}`)
  }
  if (
    release.token !== state.token ||
    release.explicit !== true ||
    release.declaredProtocol !== 'sentinel-v1' ||
    release.declaredBuildId !== SENTINEL_PROTOCOL_V1
  ) {
    return refuse('confirmation_required', 'release does not bind this sentinel')
  }
  const layout = await readAuthoritativeLayout({
    userDataPath,
    recoveryRoot,
    orcaHome: input.orcaHome ?? userDataPath,
    fs
  })
  if (layout.errors.length > 0) {
    return refuse('unresolved_layout', layout.errors.join('; '))
  }
  let storedEvidence: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(await fs.readFile(replayEvidencePath(recoveryRoot))).toString('utf8')
    )
    if (!isRecord(parsed) || !('digest' in parsed)) {
      return refuse('state_changed', 'issued evidence is unreadable')
    }
    storedEvidence = parsed
  } catch (error) {
    return refuse('state_changed', `issued evidence is unreadable: ${String(error)}`)
  }
  if (release.evidenceDigest !== storedEvidence.digest) {
    return refuse('confirmation_required', 'release does not bind the issued evidence digest')
  }
  const current = await collectOfflineReplayEvidence(
    layout,
    fs,
    Number(storedEvidence.createdAt ?? 0)
  )
  const evidenceDigest = sha256(Buffer.from(JSON.stringify(current.facts)))
  if (storedEvidence.digest !== current.digest) {
    return refuse('state_changed', 'replay evidence changed since issuance')
  }
  if (!current.noPendingReplay) {
    return refuse('pending_replay_risk', 'durable replay sources appeared after issuance')
  }
  return { ok: true, digest: evidenceDigest }
}
