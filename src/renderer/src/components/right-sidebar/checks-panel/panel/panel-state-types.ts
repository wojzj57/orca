import type { SourceControlAgentActionDialogProps } from '../../source-control/ai/SourceControlAgentActionDialog'
import type { RendererReviewEligibility } from '@/store/slices/hosted-review/gongfeng-form-owner'
import type { PendingPRCommentAiAck } from '../comments/pr-comments-ai-launch-ack'
import type { SourceControlLaunchActionId } from '../../../../../../shared/source-control/ai/recipes/source-control-ai-actions'

export type HostedReviewCreationSnapshot = {
  requestKey: string
  contextKey: string
  repoId: string
  worktreeId: string | null
  branch: string
  requestStartedAt: number
  completedAt: number
  gitFingerprint: string
  data: RendererReviewEligibility
}

export type ChecksAgentComposerState = {
  actionId: SourceControlLaunchActionId
  title: string
  description: string
  prompt: string
  launchSource: 'conflict_resolution' | 'task_page'
  launchContext?: Partial<SourceControlAgentActionDialogProps>
  commentResolution?: PendingPRCommentAiAck
}
