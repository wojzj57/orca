import { GONGFENG_RUNTIME_CAPABILITY } from '../../../../../shared/gongfeng/gongfeng-contracts'
import { GONGFENG_BOUND_REVIEW_CAPABILITY } from '../../../../../shared/gongfeng/gongfeng-review-binding'
import { normalizeGitRemoteUrl } from '../../../../../shared/git/remotes/git-remote-identity'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { runtimeEnvironmentCapabilityProof } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { captureRuntimeEnvironmentRequestRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'

export function catalogReviewOrigin(
  repo: Repo | null | undefined
): 'gongfeng' | 'other' | undefined {
  const remote = repo?.gitRemoteIdentity
  const origin =
    remote?.remoteName === 'origin'
      ? normalizeGitRemoteUrl(remote.remoteUrl)
      : remote?.originCanonicalKey
  return origin ? (origin.startsWith('git.woa.com/') ? 'gongfeng' : 'other') : undefined
}

const legacyCommitPaths = new Map([
  ['github.com', '/commit/'],
  ['gitlab.com', '/-/commit/'],
  ['bitbucket.org', '/commits/']
])

function isLegacyOriginCommit(link: string | null, sha: string): boolean {
  if (!link || !URL.canParse(link)) {
    return false
  }
  const url = new URL(link)
  const commitPath = legacyCommitPaths.get(url.host)
  if (
    !commitPath ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return false
  }
  const suffix = `${commitPath}${encodeURIComponent(sha)}`
  return (
    url.pathname.endsWith(suffix) &&
    /^\/(?:[^/]+\/)+[^/]+$/.test(url.pathname.slice(0, -suffix.length))
  )
}

export async function pairedHostedReviewRoute(
  target: Extract<RuntimeClientTarget, { kind: 'environment' }>,
  origin: ReturnType<typeof catalogReviewOrigin>,
  linkedGongfeng: boolean,
  worktreePath: string,
  headOid?: string | null,
  background?: boolean
): Promise<{
  supported: boolean
  execution: { expectedEnvironmentPairingRevision?: number; expectedEnvironmentRuntimeId?: string }
}> {
  if (origin === 'other' && !linkedGongfeng) {
    return {
      supported: true,
      execution: {
        expectedEnvironmentPairingRevision: captureRuntimeEnvironmentRequestRevision(
          target.environmentId
        )
      }
    }
  }
  const proof = await runtimeEnvironmentCapabilityProof(
    target.environmentId,
    linkedGongfeng ? GONGFENG_BOUND_REVIEW_CAPABILITY : GONGFENG_RUNTIME_CAPABILITY
  )
  const execution = {
    expectedEnvironmentRuntimeId: proof.runtimeId,
    expectedEnvironmentPairingRevision: proof.pairingRevision
  }
  if (proof.supported || origin === 'gongfeng' || linkedGongfeng) {
    return { supported: proof.supported, execution }
  }
  // Legacy hosts format commit links solely from origin. The oid is only formatted, never looked up.
  const sha = headOid || '0'.repeat(40)
  const originLink = await callRuntimeRpc<string | null>(
    target,
    'git.remoteCommitUrl',
    { worktree: `path:${worktreePath}`, sha },
    { ...execution, timeoutMs: 30_000, background }
  )
  return { supported: isLegacyOriginCommit(originLink, sha), execution }
}
