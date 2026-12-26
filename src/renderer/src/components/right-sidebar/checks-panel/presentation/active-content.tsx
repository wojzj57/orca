import React from 'react'
import { DetachedHeadBadge } from '@/components/source-control/DetachedHeadBadge'
import HostedReviewActions from '../../hosted-review/provider-actions/HostedReviewActions'
import { GitHubPRStackMap } from '../../hosted-review/provider-actions/GitHubPRStackMap'
import { ChecksPanelUpdatedAtMetadata } from './checks-panel-updated-at-metadata'
import { resolveChecksPanelHostedReviewModifierDestination } from '../review-actions/checks-panel-hosted-review-click-routing'
import { clearPendingPRCommentAiAck } from '../comments/pr-comments-ai-launch-ack'
import {
  getBrokenChecks,
  isBrokenCheck
} from '../../../../../../shared/source-control/checks/pr-checks-fix-prompt'
import { PRTriageStrip } from './triage-strip'
import { ConflictingFilesSection, MergeConflictNotice } from './conflict-summary'
import { ChecksList } from './checks-list'
import { PRCommentsList } from '../comments/comments-list'
import { openAnnotationLocation } from '@/components/editor/check-details/actions/check-annotation-open'
import { isDetailedChecksPanelReviewProvider } from '../review-state/checks-panel-review'
import type { ChecksPanelActiveContentModel } from './active-content-props'
import { ChecksPanelAgentActionDialog } from './agent-action-dialog'
import { prCommentImageUploadAddresses } from '../comments/pr-comment-image-upload-addresses'
import { ChecksPanelReviewHeader } from './review-header'
import { ChecksPanelReviewTitle } from './review-title'
import { SummaryOnlyHostedReviewChecks } from './summary-only-review-section'

export function ChecksPanelActiveContent({
  model,
  refreshError,
  coldChecks,
  coldComments,
  commentsError
}: {
  model: ChecksPanelActiveContentModel
  refreshError: string | null
  coldChecks: boolean
  coldComments: boolean
  commentsError: string | null
}): React.JSX.Element | null {
  const {
    activeConnectionId,
    activeConflictReview,
    activeGitLabReview,
    activeReview,
    activeSourceControlLaunchPlatform,
    activeWorktree,
    activeWorktreeId,
    agentComposerState,
    aiActionDisabledReason,
    fixChecksDisabledReason,
    canTargetPRComments,
    checks,
    checksError,
    checksLoaded,
    checksLoading,
    claimedCommentResolutionRef,
    commentResolutionLaunchAcceptedRef,
    comments,
    commentsLoaded,
    commentsDisabledReason,
    commentsLoading,
    commentsSelectionClearRequest,
    conflictDetailsRefreshing,
    detachedHeadDisplay,
    editingTitle,
    getGitLabProjectRef,
    gitLabPipelineCheck,
    handleAddPRComment,
    handleCancelEdit,
    handleDeleteComment,
    handleEditComment,
    handleFixChecksWithAI,
    handleLinkAnotherReview,
    handleLoadCheckDetails,
    handleOpenPR,
    handleOpenStackPR,
    handleRefresh,
    handleReplyToComment,
    handleResolve,
    handleResolveCommentsWithAI,
    handleResolveConflictsWithAI,
    handleSaveTitle,
    handleSetReaction,
    handleStartEdit,
    handleTitleKeyDown,
    handleUnlinkReview,
    hostedReviewActionState,
    isFixingChecksWithAI,
    isRefreshing,
    isResolvingConflictsWithAI,
    linkedGitLabMR,
    manualRefreshError,
    pendingCommentResolutionRef,
    pr,
    refreshHostedReviewAfterMutation,
    repo,
    resolveCommentsWithAIDisabledReason,
    saveLaunchActionDefault,
    setAgentComposerState,
    setChecksPanelContentRef,
    settings,
    sourceControlAiActionsVisible,
    stateRequestKey,
    titleDraft,
    titleInputRef,
    titleSaving,
    setTitleDraft
  } = model
  if (!activeReview) {
    return null
  }
  const hostedReviewModifierHintDestination = resolveChecksPanelHostedReviewModifierDestination(
    settings,
    Boolean(activeWorktreeId)
  )
  const commentImageAddresses = prCommentImageUploadAddresses({
    pr,
    repo,
    worktree: activeWorktree
  })
  const closeAgentActionDialog = (): void => {
    setAgentComposerState(null)
    // Keep accepted-launch payloads; other closes must drop them so later actions cannot post stale replies.
    if (!commentResolutionLaunchAcceptedRef.current) {
      pendingCommentResolutionRef.current = null
      claimedCommentResolutionRef.current = null
      clearPendingPRCommentAiAck()
    }
  }
  return (
    <div ref={setChecksPanelContentRef} className="flex-1 overflow-auto scrollbar-sleek">
      {refreshError ? (
        <div
          role="alert"
          className="border-b border-border/50 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {refreshError}
        </div>
      ) : null}
      <div className="px-3 py-3 border-b border-border space-y-2.5">
        <ChecksPanelReviewHeader
          review={activeReview}
          isRefreshing={isRefreshing}
          canUnlinkReview={activeReview.provider === 'github' ? true : linkedGitLabMR !== null}
          modifierHintDestination={hostedReviewModifierHintDestination}
          onRefresh={() => void handleRefresh()}
          onOpenReview={handleOpenPR}
          onUnlinkReview={isReadOnlyReview ? undefined : handleUnlinkReview}
          onLinkAnotherReview={isReadOnlyReview ? undefined : handleLinkAnotherReview}
        />

        {!isGongfengReview && detachedHeadDisplay && (
          <DetachedHeadBadge display={detachedHeadDisplay} side="bottom" />
        )}

        {activeReview.provider === 'github' && pr?.stack ? (
          <GitHubPRStackMap
            stack={pr.stack}
            currentPRNumber={pr.number}
            onOpenPullRequest={handleOpenStackPR}
          />
        ) : null}

        <ChecksPanelReviewTitle
          title={activeReview.title}
          editable={isDetailedReviewProvider}
          editing={editingTitle}
          draft={titleDraft}
          saving={titleSaving}
          inputRef={titleInputRef}
          onStartEdit={handleStartEdit}
          onDraftChange={setTitleDraft}
          onKeyDown={handleTitleKeyDown}
          onSave={() => void handleSaveTitle()}
          onCancel={handleCancelEdit}
        />

        {!isGongfengReview && activeReview.updatedAt && (
          <ChecksPanelUpdatedAtMetadata
            reviewShortLabel={reviewShortLabel}
            updatedAt={activeReview.updatedAt}
          />
        )}
        {isGongfengReview && (
          <div className="break-words text-xs text-muted-foreground">
            {[activeReview.gongfeng?.sourceBranch, activeReview.baseRefName]
              .filter(Boolean)
              .join(' → ')}
          </div>
        )}
        {!isReadOnlyReview && activeWorktree && repo && (
          <HostedReviewActions
            review={activeReview}
            githubPR={pr}
            repo={repo}
            worktree={activeWorktree}
            actionState={hostedReviewActionState}
            onRefreshReview={refreshHostedReviewAfterMutation}
          />
        )}
      </div>

      {shouldShowReviewTriageStrip && sourceControlAiActionsVisible && (
        <PRTriageStrip
          review={activeConflictReview ?? activeReview}
          reviewKind={reviewShortLabel}
          checks={checks}
          pipelineCheck={gitLabPipelineCheck}
          isResolvingConflictsWithAI={isResolvingConflictsWithAI}
          onResolveConflictsWithAI={() => void handleResolveConflictsWithAI()}
          resolveConflictsDisabled={Boolean(aiActionDisabledReason)}
          resolveConflictsDisabledReason={aiActionDisabledReason}
          isFixingChecksWithAI={isFixingChecksWithAI}
          onFixChecksWithAI={() => void handleFixChecksWithAI()}
          fixChecksDisabled={Boolean(fixChecksDisabledReason)}
          fixChecksDisabledReason={fixChecksDisabledReason}
        />
      )}
      {activeConflictReview && (
        <>
          {/* The triage strip owns Resolve; these sections only provide conflict information. */}
          <ConflictingFilesSection pr={activeConflictReview} />
          <MergeConflictNotice
            pr={activeConflictReview}
            isRefreshingConflictDetails={isRefreshing || conflictDetailsRefreshing}
          />
        </>
      )}
      {!isDetailedReviewProvider ? (
        <SummaryOnlyHostedReviewChecks review={activeReview} />
      ) : (
        <>
          {/* Conflicts can prevent checks running; do not claim no checks are configured before resolving them. */}
          {(!activeConflictReview ||
            checks.length > 0 ||
            gitLabPipelineCheck ||
            coldChecks ||
            (checksError && !manualRefreshError)) && (
            <ChecksList
              checks={checks}
              pipelineCheck={gitLabPipelineCheck}
              checksError={manualRefreshError ? null : checksError}
              checksLoading={checksLoading}
              loadingSkeleton={coldChecks}
              checksRead={checksLoaded}
              checkDetailsContextKey={stateRequestKey}
              onLoadCheckDetails={handleLoadCheckDetails}
              githubRepository={pr?.prRepo ?? null}
              getGitLabProjectRef={getGitLabProjectRef}
            />
          )}
          <PRCommentsList
            {...commentImageAddresses}
            comments={comments}
            commentsError={manualRefreshError ? null : commentsError}
            commentsLoading={commentsLoading}
            loadingSkeleton={coldComments}
            commentsRead={commentsLoaded}
            reviewKind={reviewShortLabel}
            commentsDisabled={!canTargetPRComments}
            commentsDisabledReason={commentsDisabledReason}
            selectionContextKey={stateRequestKey}
            selectionClearRequest={commentsSelectionClearRequest}
            resolveCommentsWithAIDisabled={Boolean(resolveCommentsWithAIDisabledReason)}
            resolveCommentsWithAIDisabledReason={resolveCommentsWithAIDisabledReason}
            onAddComment={pr ? handleAddPRComment : undefined}
            onResolveSelectedCommentsWithAI={
              sourceControlAiActionsVisible ? handleResolveCommentsWithAI : undefined
            }
            onReply={pr ? handleReplyToComment : undefined}
            onResolve={pr || activeGitLabReview ? handleResolve : undefined}
            onEditComment={pr ? handleEditComment : undefined}
            onDeleteComment={pr ? handleDeleteComment : undefined}
            onSetReaction={canTargetPRComments ? handleSetReaction : undefined}
            onOpenLocation={
              activeWorktree
                ? (path, line) =>
                    openAnnotationLocation({
                      worktreeId: activeWorktree.id,
                      executionHostId: activeWorktree.hostId,
                      path,
                      line
                    })
                : undefined
            }
          />
        ) : null
      ) : (
        (!activeConflictReview ||
          checks.length > 0 ||
          gitLabPipelineCheck ||
          coldChecks ||
          (checksError && !manualRefreshError)) && (
          <ChecksList
            checks={checks}
            pipelineCheck={gitLabPipelineCheck}
            checksError={manualRefreshError ? null : checksError}
            checksLoading={checksLoading}
            loadingSkeleton={coldChecks}
            checksRead={checksLoaded}
            showInlineDetails={!isCnbReview}
            checkDetailsContextKey={stateRequestKey}
            onLoadCheckDetails={handleLoadCheckDetails}
            githubRepository={pr?.prRepo ?? null}
            getGitLabProjectRef={getGitLabProjectRef}
          />
        )
      )}
      {!isReadOnlyReview && (
        <PRCommentsList
          imageUploadAddress={
            pr && model.repo
              ? () => ({
                  runtime: forgeCredentialTarget({
                    repoOwnerExecutionHostId: forgeOwnerHostIdForWorkspace(
                      model.repo!,
                      activeWorktree
                    )
                  }),
                  target: {
                    kind: 'repo',
                    repo: model.repo!.id,
                    source: 'origin',
                    ownerRepo: pr.prRepo ?? undefined
                  }
                })
              : undefined
          }
          editImageUploadAddress={
            pr?.prRepo && model.repo
              ? () => ({
                  runtime: forgeCredentialTarget({
                    repoOwnerExecutionHostId: forgeOwnerHostIdForWorkspace(
                      model.repo!,
                      activeWorktree
                    )
                  }),
                  target: { kind: 'slug', ...pr.prRepo!, wakeWslDistro: true }
                })
              : undefined
          }
          comments={comments}
          commentsError={manualRefreshError ? null : commentsError}
          commentsLoading={commentsLoading}
          loadingSkeleton={coldComments}
          commentsRead={commentsLoaded}
          reviewKind={reviewShortLabel}
          commentsDisabled={!canTargetPRComments}
          commentsDisabledReason={commentsDisabledReason}
          selectionContextKey={stateRequestKey}
          selectionClearRequest={commentsSelectionClearRequest}
          resolveCommentsWithAIDisabled={Boolean(resolveCommentsWithAIDisabledReason)}
          resolveCommentsWithAIDisabledReason={resolveCommentsWithAIDisabledReason}
          onAddComment={pr ? handleAddPRComment : undefined}
          onResolveSelectedCommentsWithAI={
            sourceControlAiActionsVisible ? handleResolveCommentsWithAI : undefined
          }
          onReply={pr ? handleReplyToComment : undefined}
          onResolve={pr || activeGitLabReview ? handleResolve : undefined}
          onEditComment={pr ? handleEditComment : undefined}
          onDeleteComment={pr ? handleDeleteComment : undefined}
          onSetReaction={canTargetPRComments ? handleSetReaction : undefined}
          onOpenLocation={
            activeWorktree
              ? (path, line) =>
                  openAnnotationLocation({
                    worktreeId: activeWorktree.id,
                    executionHostId: activeWorktree.hostId,
                    path,
                    line
                  })
              : undefined
          }
        />
      )}
      <ChecksPanelAgentActionDialog
        open={sourceControlAiActionsVisible && agentComposerState !== null}
        action={agentComposerState}
        onClose={closeAgentActionDialog}
        worktreeId={activeWorktreeId}
        connectionId={activeConnectionId}
        repoId={repo?.id ?? null}
        launchPlatform={activeSourceControlLaunchPlatform}
        onSaveAgentDefault={saveLaunchActionDefault}
      />
    </div>
  )
}
