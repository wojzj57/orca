import { expect, vi } from 'vitest'
import { useAppStore } from '@/store'
import { gongfengFormOwner } from './gongfeng-form-owner'
import { repoGongfengReviewScope } from './gongfeng-review-scope'
import { readRuntimeStatuses } from '../runtime-status/views/runtime-status-owner'
import { deriveGitRemoteIdentity } from '../../../../../shared/git/remotes/git-remote-identity'
import { RUNTIME_PROTOCOL_VERSION } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import { replaceRuntimeEnvironmentRevisions } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'

export const repoPath = '/checkout'
export const gitHubUrl = 'https://github.com/team/project.git'
export const gitLabUrl = 'https://gitlab.com/team/project.git'
export const privateGitLabUrl = 'https://gitlab.example.test/team/project.git'
export const bitbucketUrl = 'https://bitbucket.org/team/project.git'
const legacyCommitLinks = new Map([
  [gitHubUrl, 'https://github.com/team/project/commit'],
  [gitLabUrl, 'https://gitlab.com/team/project/-/commit'],
  [bitbucketUrl, 'https://bitbucket.org/team/project/commits']
])
export const gongfengUrl = 'https://git.woa.com/team/project.git'
export const expected = {
  projectId: 12,
  projectPath: 'team/project',
  sourceProjectId: 12,
  sourceBranch: 'pushed',
  headSha: 'a'.repeat(40)
}
export const identity = {
  projectId: 12,
  globalId: 401,
  iid: 8,
  sourceProjectId: 12,
  sourceBranch: 'pushed'
}
export const linked = {
  number: 8,
  url: 'https://git.woa.com/team/project/merge_requests/8',
  gongfeng: identity
}
export const args = {
  repoId: 'project',
  provider: 'gongfeng' as const,
  base: 'main',
  head: 'local-feature',
  title: 'Review',
  worktreePath: repoPath,
  expectedGongfeng: expected
}
export const openReview = {
  ...linked,
  provider: 'gongfeng',
  state: 'open',
  headSha: expected.headSha,
  baseRefName: 'main'
}
export const found = {
  provider: 'gongfeng',
  reviewLookupOutcome: 'found',
  review: linked,
  defaultBaseRef: 'refs/remotes/origin/main',
  gongfengCreateIdentity: expected
}

type Rpc = {
  selector: string
  method: string
  params: Record<string, string>
  expectedEnvironmentRuntimeId?: string
  expectedEnvironmentPairingRevision?: number
}
export function pairedStore(
  env: string,
  origin: string,
  upstream: string | null,
  capabilities: string[],
  answer: (rpc: Rpc) => unknown,
  runtimeId = () => env,
  legacyCatalog = false
) {
  const calls: Rpc[] = []
  replaceRuntimeEnvironmentRevisions([{ id: env, createdAt: 17 }])
  vi.stubGlobal('window', {
    api: {
      runtimeEnvironments: {
        call: async (rpc: Rpc) => {
          calls.push(rpc)
          expect(rpc.selector).toBe(env)
          if (rpc.method === 'status.get') {
            return {
              ok: true,
              result: {
                runtimeId: runtimeId(),
                runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
                capabilities: [...capabilities]
              }
            }
          }
          if (rpc.method === 'git.remoteCommitUrl') {
            expect(rpc.params.worktree).toBe(`path:${repoPath}`)
            const commitLink = legacyCommitLinks.get(origin)
            return { ok: true, result: commitLink ? `${commitLink}/${rpc.params.sha}` : null }
          }
          return { ok: true, result: await answer(rpc) }
        }
      }
    }
  })
  const remote = deriveGitRemoteIdentity(
    [`origin ${origin} (fetch)`, upstream && `upstream ${upstream} (fetch)`]
      .filter(Boolean)
      .join('\n')
  )
  expect(remote?.remoteName).toBe(upstream ? 'upstream' : 'origin')
  useAppStore.setState({
    repos: [
      {
        id: 'project',
        path: repoPath,
        displayName: 'Project',
        addedAt: 1,
        badgeColor: '',
        executionHostId: `runtime:${env}`,
        gitRemoteIdentity:
          remote && legacyCatalog
            ? {
                remoteName: remote.remoteName,
                remoteUrl: remote.remoteUrl,
                canonicalKey: remote.canonicalKey
              }
            : remote
      }
    ],
    runtimeEnvironments: [
      {
        id: env,
        name: env,
        runtimeId: env,
        createdAt: 17,
        updatedAt: 17,
        lastUsedAt: null,
        preferredEndpointId: 'fixture',
        endpoints: []
      }
    ],
    hostedReviewCache: {},
    prCache: {}
  })
  const state = useAppStore.getState()
  const form = {
    ...args,
    gongfengFormOwner: gongfengFormOwner(
      env,
      repoGongfengReviewScope(state.repos[0], state.runtimeEnvironments, readRuntimeStatuses()),
      { expectedEnvironmentPairingRevision: 17, expectedEnvironmentRuntimeId: env }
    )
  }
  return { store: useAppStore, calls, form }
}
