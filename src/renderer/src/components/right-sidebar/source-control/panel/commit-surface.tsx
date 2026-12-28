import { useStore } from 'zustand'
import { githubCreationImageUploadAddress } from '@/components/github/github-creation-image-upload-address'
import { getRepositoryGitCommitIdentitySectionId } from '@/components/settings/repository/repository-settings-targets'
import { useAppStore } from '@/store'
import { getRepoExecutionHostId } from '#shared/execution-host/execution-host'
import { CreateHostedReviewComposer } from '../../hosted-review/creation/CreateHostedReviewComposer'
import { CommitArea } from '../commit/commit-area'
import { localizedDivergedTwinsNextStep } from '@/lib/source-control/actions/source-control-primary-action'
import type { SourceControlPanelReadyProps } from './panel-props'

type SourceControlCommitSurfaceProps = Pick<
  SourceControlPanelReadyProps,
  'activeRepo' | 'model' | 'worktreePath'
> & {
  showGenericEmptyState: boolean
}

/** Create review form when the branch is ready for one; otherwise the commit box and its actions. */
export function SourceControlCommitSurface({
  activeRepo,
  model,
  showGenericEmptyState,
  worktreePath
}: SourceControlCommitSurfaceProps) {
  const {
    createPrIntentNotice,
    directCreatePrAction,
    divergedTwinsNextStep,
    handleCreatePullRequest,
    hostedReviewCreateProvider,
    primaryAction,
    pushRecovery,
    remoteActionError
  } = model
  const commitMessage = useStore(model.operationView, (s) => s.draft)
  const divergedTwinsNotice = divergedTwinsNextStep
    ? localizedDivergedTwinsNextStep(
        divergedTwinsNextStep,
        model.remoteStatusForActions?.upstreamName
      )
    : null
  // Sync's review stop is the only Sync error shown verbatim (others are rewritten), and the
  // warning line already names its next step; matching on text would break on a language switch.
  const hideTwinsSyncStop =
    divergedTwinsNotice !== null &&
    remoteActionError?.kind === 'sync' &&
    remoteActionError.message === remoteActionError.rawError

  if (directCreatePrAction) {
    return (
      <CreateHostedReviewComposer
        key={`${activeRepo.id}:${model.activeWorktreeId ?? worktreePath}:${model.branchName}`}
        {...model.reviewForm}
        imageUpload={githubCreationImageUploadAddress(
          activeRepo,
          worktreePath,
          hostedReviewCreateProvider,
          model.onPrImageUploadPending
        )}
        gongfengProjectPath={model.hostedReviewCreation?.gongfengProjectPath}
        gongfengFormOwner={model.hostedReviewCreation?.gongfengFormOwner}
        provider={hostedReviewCreateProvider}
        branch={
          hostedReviewCreateProvider === 'gongfeng'
            ? (model.hostedReviewCreation?.head ?? model.branchName)
            : model.branchName
        }
        createError={
          createPrIntentNotice?.tone === 'destructive' ? createPrIntentNotice.message : null
        }
        isCreating={model.isCreatingPr}
        primaryAction={directCreatePrAction}
        dropdownItems={model.dropdownItems}
        onPrimaryAction={(stacked) => {
          void handleCreatePullRequest(stacked)
        }}
        onDropdownAction={model.handleActionInvoke}
      />
    )
  }

  return (
    <CommitArea
      showComposer={!showGenericEmptyState}
      commitMessage={commitMessage}
      onCommitMessageChange={model.updateCommitDraft}
      readiness={{
        stagedCount: model.grouped.staged.length,
        hasPartiallyStagedChanges: model.hasPartiallyStagedChanges,
        hasUnresolvedConflicts: model.unresolvedConflicts.length > 0
      }}
      progress={{
        isStaging: model.isStaging,
        isCommitting: model.isCommitting,
        isCreatingPr: model.isCreatingPr || model.isCreatePrIntentInFlight,
        isCreatePrIntentInFlight: model.isCreatePrIntentInFlight,
        isRemoteOperationActive: model.isRemoteOperationActive || model.isAbortingOperation,
        inFlightRemoteOpKind: model.inFlightRemoteOpKind
      }}
      generator={{
        enabled: model.sourceControlAiActionsVisible,
        agentConfigured: model.resolvedCommitMessageAi?.ok === true,
        isGenerating: model.commitMessageGeneration.isGenerating,
        start: model.commitMessageGeneration.handleGenerateCommitMessageClick,
        cancel: model.commitMessageGeneration.handleCancelGenerate
      }}
      primaryAction={
        model.isExecutingBulk && primaryAction.kind === 'stage'
          ? { ...primaryAction, disabled: true }
          : primaryAction
      }
      onPrimaryAction={model.handlePrimaryClick}
      dropdownItems={model.dropdownItems}
      onDropdownAction={model.handleActionInvoke}
      divergedTwinsNotice={divergedTwinsNotice}
      notices={{
        commitError: model.commitError,
        commitFailureFix: model.commitFailureFix,
        pushRecovery,
        pushFailureFix: model.pushFailureFix,
        recoveryAgent: model.recoveryAgent,
        openAiSettings: model.openSourceControlAiSettings,
        remoteActionError:
          pushRecovery || hideTwinsSyncStop ? null : (remoteActionError?.message ?? null),
        createPrIntentNotice,
        generateError: model.commitMessageGeneration.generateError
      }}
      commitIdentityPreview={model.commitIdentityPreview}
      onOpenCommitIdentitySettings={() => {
        const { openSettingsTarget, openSettingsPage, setSettingsSearchQuery } =
          useAppStore.getState()
        setSettingsSearchQuery('')
        openSettingsTarget({
          pane: 'repo',
          repoId: activeRepo.id,
          hostId: getRepoExecutionHostId({
            connectionId: activeRepo.connectionId,
            executionHostId: activeRepo.executionHostId
          }),
          sectionId: getRepositoryGitCommitIdentitySectionId(activeRepo.id)
        })
        openSettingsPage()
      }}
    />
  )
}
