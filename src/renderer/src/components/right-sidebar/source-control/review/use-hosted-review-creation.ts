import { hostedReviewProviderSupportsDraft } from '#shared/source-control/hosted-review/hosted-review-contracts'
import { useAppStore } from '@/store'
import { resolveSourceControlAiPrCreationDefaults } from '../../../../../../shared/source-control/ai/source-control-ai-operation-policy'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { useSourceControlScope } from '../panel/worktree-scope'
import { translate } from '@/i18n/i18n'
import {
  hostedReviewBaseMatchesHead,
  normalizeHostedReviewHeadRef,
  normalizeHostedReviewBaseRef as stripBaseRef
} from '../../../../../../shared/source-control/hosted-review/hosted-review-refs'
import { resolveBlockedCreateReviewNoticeMessage } from './source-control-create-review-blocked-action'
import {
  localizedCreateFailure,
  localizedCreateException
} from '../../hosted-review/provider-actions/hosted-review-create-failure-copy'
import type { SourceControlStoreActions } from '../listing/use-store-actions'
import type { SourceControlWorktreeContext } from '../listing/use-worktree-context'
import type { SourceControlWorktreeOperationState } from '../panel/use-worktree-operation-state'
import { setCreatePrIntentNotice } from '../panel/worktree-operation-store'
import type { SourceControlCreateReviewComposer } from './use-create-review-composer'
import type { SourceControlHostedReviewCreated } from './use-hosted-review-created'
import type { HostedReviewCreatedContext } from './hosted-review-creation-state'
import type { SourceControlHostedReviewState } from './use-hosted-review-state'
import type { SourceControlPullRequestGeneration } from './use-pull-request-generation'
import type { PullRequestGenerationFields } from '@/store/slices/hosted-review/generation/pull-request-generation-state'
import { useGenerateBeforeCreatePullRequest } from '../../hosted-review/creation/use-generate-before-create-pull-request'
import { captureCreatedReviewTarget } from '../../hosted-review/creation/created-review-foreground'
import { showHostedReviewReceipt } from '../../hosted-review/creation/hosted-review-receipt'
import { runWithFinally } from '@/lib/run-with-finally'

/** Already-open and partial-stack failures can leave a real review that still needs linking. */
export function useSourceControlHostedReviewCreation({
  activePullRequestGenerationKey,
  activeRepo,
  activeWorktreeId,
  branchName,
  createHostedReview,
  createStackedHostedReview,
  handleGeneratePullRequestFields,
  handlePullRequestCreated,
  hostedReviewCreateCopy,
  hostedReviewCreateProvider,
  hostedReviewCreation,
  operationStore,
  prAiGenerationEnabled,
  prBase,
  prImageUploadPendingRef,
  prBody,
  prDraft,
  prFieldRevisions,
  prFieldsAreSeedPlaceholders,
  prGenerating,
  prTitle,
  pullRequestFieldsInitialized,
  worktreePath
}: Pick<
  SourceControlCreateReviewComposer,
  | 'prFieldRevisions'
  | 'prFieldsAreSeedPlaceholders'
  | 'pullRequestFieldsInitialized'
  | 'handleGeneratePullRequestFields'
> & {
  activePullRequestGenerationKey: SourceControlPullRequestGeneration['activePullRequestGenerationKey']
  activeRepo: SourceControlWorktreeContext['activeRepo']
  activeWorktreeId: string | null
  branchName: string
  createHostedReview: SourceControlStoreActions['createHostedReview']
  createStackedHostedReview: SourceControlStoreActions['createStackedHostedReview']
  handlePullRequestCreated: SourceControlHostedReviewCreated['handlePullRequestCreated']
  hostedReviewCreateCopy: SourceControlHostedReviewState['hostedReviewCreateCopy']
  hostedReviewCreateProvider: SourceControlHostedReviewState['hostedReviewCreateProvider']
  hostedReviewCreation: SourceControlHostedReviewState['hostedReviewCreation']
  operationStore: SourceControlWorktreeOperationState['operationStore']
  prImageUploadPendingRef?: React.RefObject<boolean>
  prAiGenerationEnabled: boolean
  prBase: string
  prBody: string
  prDraft: boolean
  prGenerating: boolean
  prTitle: string
  remoteStatus?: SourceControlWorktreeContext['remoteStatus']
  worktreePath: string | null
}) {
  const placementWorkspaceId = useSourceControlScope()?.placementWorkspaceId ?? activeWorktreeId
  const createPullRequest = useCallback(
    async (stacked = false, generated?: PullRequestGenerationFields): Promise<void> => {
      if (
        prImageUploadPendingRef?.current ||
        !activeRepo ||
        !activeWorktreeId ||
        !worktreePath ||
        !hostedReviewCreation ||
        prGenerating
      ) {
        return
      }

      if (!hostedReviewCreation.canCreate) {
        // Blocked clicks show inline prerequisite guidance.
        const message = resolveBlockedCreateReviewNoticeMessage(hostedReviewCreation)
        if (message) {
          setCreatePrIntentNotice(operationStore, {
            tone: 'destructive',
            message
          })
        }
        return
      }

      const currentDefaults = resolveSourceControlAiPrCreationDefaults({
        settings: useAppStore.getState().settings ?? {},
        repo: activeRepo
      })
      const fields = generated ?? { base: prBase, title: prTitle, body: prBody, draft: prDraft }
      const base = fields.base.trim()
      const baseBranch = stripBaseRef(base)
      const title = fields.title.trim()

      if (!title) {
        setCreatePrIntentNotice(operationStore, {
          tone: 'destructive',
          message: translate(
            'auto.components.right.sidebar.SourceControl.f3a8b2c1d0e5',
            'Enter a {{value0}} title.',
            { value0: hostedReviewCreateCopy.reviewLabel }
          )
        })
        return
      }

      if (
        !baseBranch ||
        hostedReviewBaseMatchesHead(base, hostedReviewCreation?.head ?? branchName)
      ) {
        setCreatePrIntentNotice(operationStore, {
          tone: 'destructive',
          message: translate(
            'auto.components.right.sidebar.SourceControl.ae743199cd',
            'Choose a different base branch before creating a {{value0}}.',
            { value0: hostedReviewCreateCopy.reviewLabel }
          )
        })
        return
      }

      setCreatePrIntentNotice(operationStore, null)
      const target = captureCreatedReviewTarget(
        activeRepo,
        activeWorktreeId,
        branchName,
        hostedReviewCreation
      )
      const showCreateError = (message: string): void => {
        if (target.isCurrent()) {
          setCreatePrIntentNotice(operationStore, { tone: 'destructive', message })
        } else {
          toast.error(message)
        }
      }
      const createdContext = (): HostedReviewCreatedContext => ({
        target,
        openChecks:
          useAppStore.getState().activeWorktreeId === placementWorkspaceId &&
          target.isForeground('source-control')
      })
      try {
        const createInput = {
          repoId: activeRepo.id,
          repoOwnerExecutionHostId: target.executionHostId,
          provider: hostedReviewCreateProvider,
          ...(hostedReviewCreateProvider === 'gongfeng' && {
            expectedGongfeng: hostedReviewCreation?.gongfengCreateIdentity,
            gongfengFormOwner: hostedReviewCreation?.gongfengFormOwner
          }),
          base,
          head: normalizeHostedReviewHeadRef(branchName),
          title,
          body: fields.body,
          draft: fields.draft && hostedReviewProviderSupportsDraft(hostedReviewCreateProvider),
          worktreePath,
          useTemplate: currentDefaults.useTemplate
        }
        const result = stacked
          ? await createStackedHostedReview(activeRepo.path, createInput)
          : await createHostedReview(activeRepo.path, createInput)

        if (result.ok) {
          const context = createdContext()
          if (!context.openChecks && hostedReviewCreateProvider !== 'gongfeng') {
            showHostedReviewReceipt(hostedReviewCreateProvider, result, activeWorktreeId)
          }
          await handlePullRequestCreated(
            {
              provider: hostedReviewCreateProvider,
              number: result.number,
              ...('gongfeng' in result && { gongfeng: result.gongfeng }),
              url: result.url
            },
            { ...context, openAfterCreate: currentDefaults.openAfterCreate }
          )
          if (
            context.openChecks &&
            currentDefaults.openAfterCreate &&
            createdReviewIsForeground(context.worktreeId)
          ) {
            openAppHttpLink(result.url, { worktreeId: activeWorktreeId })
          }
          return
        }

        if ('existingReview' in result && result.existingReview?.url) {
          const number = result.existingReview.number
          showHostedReviewReceipt(
            hostedReviewCreateProvider,
            result.existingReview,
            activeWorktreeId,
            true
          )
          if (number) {
            await handlePullRequestCreated(
              {
                provider: hostedReviewCreateProvider,
                number,
                gongfeng: result.existingReview.gongfeng,
                url: result.existingReview.url
              },
              { ...createdContext(), existing: true }
            )
            return
          }
        }

        // Link the created review before reporting stack-registration failure so the workspace knows it exists.
        if ('createdReview' in result && result.createdReview?.url) {
          const { number, url } = result.createdReview
          if (number) {
            await handlePullRequestCreated(
              {
                provider: hostedReviewCreateProvider,
                number,
                url
              },
              createdContext()
            )
          }
        }

        showCreateError(localizedCreateFailure(result, hostedReviewCreateProvider))
      } catch (error) {
        showCreateError(localizedCreateException(error, hostedReviewCreateCopy.reviewLabel))
      }
    },
    [
      activeRepo,
      activeWorktreeId,
      branchName,
      createHostedReview,
      createStackedHostedReview,
      handlePullRequestCreated,
      hostedReviewCreation,
      hostedReviewCreateCopy.reviewLabel,
      hostedReviewCreateProvider,
      prBase,
      prImageUploadPendingRef,
      prBody,
      prDraft,
      prGenerating,
      prTitle,
      operationStore,
      placementWorkspaceId,
      worktreePath
    ]
  )

  const { handleCreatePullRequest: generateThenCreatePullRequest } =
    useGenerateBeforeCreatePullRequest({
      aiGenerationEnabled: prAiGenerationEnabled,
      canCreate: hostedReviewCreation?.canCreate === true,
      createPullRequest,
      fields: { base: prBase, title: prTitle, body: prBody, draft: prDraft },
      fieldRevisions: prFieldRevisions,
      fieldsInitialized: pullRequestFieldsInitialized,
      fieldsAreSeedPlaceholders: prFieldsAreSeedPlaceholders,
      generatePullRequestFields: handleGeneratePullRequestFields,
      generationKey: activePullRequestGenerationKey,
      repo: activeRepo
    })

  const handleCreatePullRequest = useCallback(
    async (stacked = false): Promise<void> => {
      if (!activeWorktreeId || operationStore.getState().isCreatingPr) {
        return
      }
      // Hold the click through creation so eligibility refreshes cannot close the composer during generation.
      operationStore.setState({ isCreatingPr: true })
      await runWithFinally(
        () => generateThenCreatePullRequest(stacked),
        () => operationStore.setState({ isCreatingPr: false })
      )
    },
    [activeWorktreeId, generateThenCreatePullRequest, operationStore]
  )

  return { handleCreatePullRequest }
}

export type SourceControlHostedReviewCreation = ReturnType<
  typeof useSourceControlHostedReviewCreation
>
