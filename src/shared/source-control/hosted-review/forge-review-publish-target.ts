import { parseCnbRepository } from '../../cnb/identity/cnb-repository'
import { parseGongfengRemote } from '../../gongfeng/gongfeng-remote'
import {
  isSafeGitRemoteName,
  isSafePushTargetRemoteUrl
} from '../../git/remotes/git-push-target-validation'
import { getWorkspaceAttachments } from '../../workspace-attachments/workspace-attachments'
import type { WorkspaceAttachmentMetadata } from '../../workspace-attachments/workspace-attachment-legacy'
import type { GitPushTarget } from '../../worktree/types'

type ForgeReviewProvider = 'cnb' | 'gongfeng'

export function forgeReviewPublishProvider(
  worktree: WorkspaceAttachmentMetadata | null | undefined
): ForgeReviewProvider | 'ambiguous' | null {
  const providers = new Set<ForgeReviewProvider>()
  for (const item of getWorkspaceAttachments(worktree)) {
    if (item.provider === 'cnb' && item.type === 'pr') {
      providers.add('cnb')
    }
    if (item.provider === 'gongfeng' && item.type === 'mr') {
      providers.add('gongfeng')
    }
  }
  if (providers.size > 1) {
    return 'ambiguous'
  }
  return providers.values().next().value ?? null
}

export function hasVerifiedForgeReviewPublishTarget(
  worktree: WorkspaceAttachmentMetadata | null | undefined
): boolean {
  try {
    resolveForgeReviewPublishTarget(worktree, undefined)
    return true
  } catch {
    return false
  }
}

export function resolveForgeReviewPublishTarget(
  worktree: WorkspaceAttachmentMetadata | null | undefined,
  requested: GitPushTarget | undefined
): GitPushTarget | undefined {
  const provider = forgeReviewPublishProvider(worktree)
  if (!provider) {
    return requested
  }
  const saved = worktree?.pushTarget
  if (
    provider === 'ambiguous' ||
    !saved?.remoteUrl ||
    typeof saved.remoteName !== 'string' ||
    !isSafeGitRemoteName(saved.remoteName) ||
    typeof saved.branchName !== 'string' ||
    !saved.branchName ||
    saved.branchName.startsWith('-') ||
    !isSafePushTargetRemoteUrl(saved.remoteUrl) ||
    (provider === 'cnb' && !parseCnbRepository(saved.remoteUrl)) ||
    (provider === 'gongfeng' && !parseGongfengRemote(saved.remoteUrl))
  ) {
    throw new Error(
      'Review source push target is unavailable. Verify its source repository and branch before publishing.'
    )
  }
  return saved
}
