import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import {
  getHostedReviewCacheKey,
  linkedReviewHintKey
} from '@/store/slices/hosted-review/hosted-review-cache-identity'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { GongfengCheck } from '../../../../../../shared/gongfeng/gongfeng-contracts'
import FolderWorkspacePrChecksPanel from '../../hosted-review/folder-checks/FolderWorkspacePrChecksPanel'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../../../shared/workspace/identity/workspace-scope'
import { GongfengReviewChecks } from '../review-data/gongfeng-review-checks'
import ChecksPanel from '../ChecksPanel'

const decline = async () => false
const repo = {
  id: 'sample',
  path: '/sample',
  displayName: 'Sample',
  badgeColor: 'blue',
  addedAt: 1
}
const worktree = makeWorktree({
  id: 'sample::/sample',
  path: repo.path,
  repoId: repo.id,
  hostId: 'local',
  branch: 'refs/heads/feature',
  linkedGongfengMR: { iid: 7, projectPath: 'example/sample', projectId: 11, globalId: 107 },
  head: 'ab'.repeat(20)
})
const review: HostedReviewInfo = {
  provider: 'gongfeng',
  number: 7,
  state: 'open',
  title: 'Check the release build',
  status: 'neutral',
  mergeable: 'UNKNOWN',
  url: 'https://git.woa.com/example/sample/merge_requests/7',
  headSha: worktree.head,
  baseRefName: 'main',
  updatedAt: '',
  gongfeng: { projectId: 11, globalId: 107, iid: 7, sourceProjectId: 12, sourceBranch: 'feature' }
}
const cacheKey = getHostedReviewCacheKey(repo.path, 'feature', null, repo.id, null, 'local', true)
const checks: GongfengCheck[] = [
  {
    name: 'Compile',
    status: 'success',
    description: 'Release build completed.',
    url: 'https://ci.example.invalid/jobs/12'
  },
  { name: 'Integration tests', status: 'failed', description: 'Two tests failed.', url: null },
  {
    name: 'Package',
    status: 'pending',
    description: null,
    url: 'https://user:pass@example.invalid/path'
  },
  { name: 'Lint', status: 'failed', description: null, url: 'file:///sample/log' }
]

function panelFixture(rows: GongfengCheck[]) {
  return defineFixture({
    width: 360,
    store: {
      repos: [repo],
      worktreesByRepo: { [repo.id]: [worktree] },
      activeWorktreeId: worktree.id,
      activeWorkspaceExecutionHostId: 'local',
      activeRepoId: repo.id,
      rightSidebarOpen: true,
      rightSidebarTab: 'checks',
      hostedReviewCache: {
        [cacheKey]: {
          data: review,
          fetchedAt: Date.now(),
          linkedReviewHintKey: linkedReviewHintKey(worktree)
        }
      }
    },
    setup() {
      Object.assign(window.api, {
        hostedReview: {
          forBranch: async () => ({ review, readOutcome: 'provider' }),
          getCreationEligibility: async () => ({
            provider: 'gongfeng',
            canCreate: false,
            blockedReason: 'existing_review',
            review: { number: 7, url: review.url },
            reviewLookupOutcome: 'found'
          })
        }
      })
      const upstreamStatus = { hasUpstream: true, ahead: 0, behind: 0 }
      Object.assign(window.api, {
        git: {
          status: async () => ({
            entries: [],
            head: worktree.head,
            branch: 'feature',
            upstreamStatus
          }),
          upstreamStatus: async () => upstreamStatus
        }
      })
      Object.assign(window.api.runtime, {
        call: async ({ method }: { method: string }) => {
          if (method !== 'gongfeng.checks') {
            throw new Error(`Unexpected fixture RPC ${method}`)
          }
          return {
            id: method,
            ok: true,
            result: { ok: true, value: { headSha: worktree.head, checks: rows } }
          }
        }
      })
    },
    render: () => (
      <ConfirmationDialogContext.Provider value={decline}>
        <ChecksPanel />
      </ConfirmationDialogContext.Provider>
    )
  })
}

export const unpaired = defineFixture({
  width: 360,
  store: { runtimeEnvironments: [] },
  render: () => (
    <GongfengReviewChecks
      repo={{ ...repo, executionHostId: 'runtime:checks-host' }}
      worktree={{ ...worktree, hostId: 'runtime:checks-host' }}
      review={review}
    />
  )
})

export const nonempty = panelFixture(checks)
export const duplicateRuns = panelFixture([
  { id: 91, name: 'Build', status: 'success', description: 'Linux', url: null },
  { id: 92, name: 'Build', status: 'failed', description: 'Windows', url: null },
  { name: 'Legacy', status: 'pending', description: null, url: null },
  { name: 'Legacy', status: 'pending', description: null, url: null }
])
export const empty = panelFixture([])

const sibling = { ...repo, id: 'sibling', path: '/sibling', displayName: 'Sibling' }
const siblingWorktree = makeWorktree({
  ...worktree,
  id: 'sibling::/sibling',
  path: sibling.path,
  repoId: sibling.id,
  displayName: 'Sibling',
  linkedGongfengMR: { iid: 7, projectPath: 'example/sibling', globalId: 307, projectId: 33 }
})
const folderWorkspace = makeFolderWorkspace({ id: 'checks-folder', name: 'Checks folder' })
const folderKey = folderWorkspaceKey(folderWorkspace.id)
const siblingReview: HostedReviewInfo = {
  ...review,
  title: 'Sibling merge request',
  url: 'https://git.woa.com/example/sibling/merge_requests/7',
  gongfeng: { projectId: 33, globalId: 307, iid: 7, sourceProjectId: 33, sourceBranch: 'feature' }
}
export const folder = defineFixture({
  width: 360,
  store: {
    activeWorkspaceKey: folderKey,
    activeWorkspaceExecutionHostId: 'local',
    folderWorkspaces: [folderWorkspace],
    repos: [repo, sibling],
    worktreesByRepo: { [repo.id]: [worktree], [sibling.id]: [siblingWorktree] },
    workspaceLineageByChildKey: Object.fromEntries(
      [worktree, siblingWorktree].map((child) => {
        const key = worktreeWorkspaceKey(child.id)
        return [
          key,
          {
            childWorkspaceKey: key,
            parentWorkspaceKey: folderKey,
            origin: 'orchestration',
            createdAt: 1,
            capture: { source: 'orchestration-context', confidence: 'explicit' }
          }
        ]
      })
    ),
    hostedReviewCache: {
      [cacheKey]: {
        data: review,
        fetchedAt: Date.now(),
        linkedReviewHintKey: linkedReviewHintKey(worktree)
      },
      [getHostedReviewCacheKey(sibling.path, 'feature', null, sibling.id, null, 'local', true)]: {
        data: siblingReview,
        fetchedAt: Date.now(),
        linkedReviewHintKey: linkedReviewHintKey(siblingWorktree)
      }
    }
  },
  setup() {
    Object.assign(window.api, {
      hostedReview: {
        forBranch: async ({ repoPath }: { repoPath: string }) => ({
          review: repoPath === sibling.path ? siblingReview : review,
          readOutcome: 'provider'
        })
      }
    })
    Object.assign(window.api.runtime, {
      call: async ({ method, params }: { method: string; params: { repo: string } }) => {
        if (method !== 'gongfeng.checks') {
          throw new Error(`Unexpected fixture RPC ${method}`)
        }
        return {
          id: method,
          ok: true,
          result: {
            ok: true,
            value: { headSha: worktree.head, checks: params.repo === 'id:sibling' ? [] : checks }
          }
        }
      }
    })
  },
  render: () => <FolderWorkspacePrChecksPanel />
})
