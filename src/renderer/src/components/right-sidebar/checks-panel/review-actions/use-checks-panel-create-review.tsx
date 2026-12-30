import { useCallback, useLayoutEffect, useRef } from 'react'
import { appStoreActions } from '@/store/actions'
import { toast } from 'sonner'
import { formatCreateError } from '../../hosted-review/creation/create-pull-request-review-copy'
import { localizedCreateException } from '../../hosted-review/provider-actions/hosted-review-create-failure-copy'
import {
  hostedReviewBaseMatchesHead,
  normalizeHostedReviewBaseRef as stripBaseRef,
  normalizeHostedReviewHeadRef
} from '../../../../../../shared/source-control/hosted-review/hosted-review-refs'
import { hostedReviewProviderSupportsDraft } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { clearPullRequestGenerationRequiresPushBeforeCreate } from '@/store/slices/hosted-review/generation/pull-request-generation'
import { translate } from '@/i18n/i18n'
import type { PullRequestGenerationFields } from '@/store/slices/hosted-review/generation/pull-request-generation-state'
import { useGenerateBeforeCreatePullRequest } from '../../hosted-review/creation/use-generate-before-create-pull-request'
import { captureCreatedReviewTarget } from '../../hosted-review/creation/created-review-foreground'
import { showHostedReviewReceipt } from '../../hosted-review/creation/hosted-review-receipt'
import { matchesCreatedGitLabReview } from '../refresh/checks-panel-git-status-snapshot'
import { useChecksPanelCreatedReview } from './use-checks-panel-created-review'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { ChecksPanelGroups } from '../panel/panel-groups'

export function useChecksPanelCreateReview(
  groups: Pick<
    ChecksPanelGroups,
    | 'workspace'
    | 'panel'
    | 'creation'
    | 'gitStatus'
    | 'review'
    | 'eligibility'
    | 'composer'
    | 'polling'
    | 'reviewActions'
    | 'branchActions'
  >
) {
  const { workspace, panel, creation, gitStatus, eligibility, composer, branchActions } = groups
  const { activeWorktreeId, activeWorktreePath, branch, repo } = workspace
  const { mountedRef, panelContextKey, panelContextKeyRef } = panel
  const { createPrInFlightRef, setCreatePrError, setIsCreatingPr } = creation
  const { setGitStatusRefreshNonce } = gitStatus
  const { createHostedReview, createStackedHostedReview, updatePullRequestGenerationRecord } =
    appStoreActions
  const {
    activePullRequestGenerationKey,
    createComposerOpen,
    createPrPushFirst,
    hostedReviewCreateCopy,
    hostedReviewCreateProvider,
    hostedReviewCreation,
    prCreationDefaults
  } = eligibility
  const {
    handleGeneratePullRequestFields,
    prAiGenerationEnabled,
    prBase,
    prImageUploadPendingRef,
    prBody,
    prDraft,
    prFieldRevisions,
    prFieldsAreSeedPlaceholders,
    prGenerating,
    prTitle,
    pullRequestFieldsInitialized
  } = composer
  const { pushBeforeCreatePullRequest } = branchActions
  const handlePullRequestCreated = useChecksPanelCreatedReview(groups)
  const visibleTargetIdRef = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    visibleTargetIdRef.current = panel.isPanelVisible ? (activeWorktreeId ?? undefined) : undefined
    return () => {
      visibleTargetIdRef.current = undefined
    }
  }, [activeWorktreeId, panel.isPanelVisible])

  const createPullRequest = useCallback(
    async (stacked = false, generated?: PullRequestGenerationFields): Promise<void> => {
      const requestContextKey = panelContextKey
      const panelShowsRequest = panelContextKeyRef.current === requestContextKey
      if (
        !repo ||
        !activeWorktreeId ||
        !branch ||
        !createComposerOpen ||
        prGenerating ||
        (panelShowsRequest && createPrInFlightRef.current)
      ) {
        return
      }
      const isCurrentCreateRequest = (): boolean =>
        panelContextKeyRef.current === requestContextKey &&
        createPrInFlightRef.current === requestContextKey
      if (prImageUploadPendingRef.current) {
        return
      }
      const fields = generated ?? { base: prBase, title: prTitle, body: prBody, draft: prDraft }
      const base = fields.base.trim()
      const baseBranch = stripBaseRef(base)
      const title = fields.title.trim()
      const worktreePath = activeWorktreePath ?? repo.path
      const invalidFieldsError = !title
        ? translate(
            'auto.components.right.sidebar.SourceControl.f3a8b2c1d0e5',
            'Enter a {{value0}} title.',
            {
              value0: hostedReviewCreateCopy.reviewLabel
            }
          )
        : !baseBranch || hostedReviewBaseMatchesHead(base, hostedReviewCreation?.head ?? branch)
          ? translate(
              'auto.components.right.sidebar.SourceControl.ae743199cd',
              'Choose a different base branch before creating a {{value0}}.',
              { value0: hostedReviewCreateCopy.reviewLabel }
            )
          : null
      if (invalidFieldsError) {
        if (panelShowsRequest) {
          setCreatePrError(invalidFieldsError)
        }
        return
      }

      if (panelShowsRequest) {
        createPrInFlightRef.current = requestContextKey
        setIsCreatingPr(true)
        setCreatePrError(null)
      }
      let pushed = false
      const target = captureCreatedReviewTarget(
        repo,
        activeWorktreeId,
        branch,
        hostedReviewCreation
      )
      const showCreateError = (message: string): void => {
        if (mountedRef.current && isCurrentCreateRequest() && target.isCurrent()) {
          setCreatePrError(message)
        } else {
          toast.error(message)
        }
      }
      try {
        const shouldPushBeforeCreate =
          hostedReviewCreateProvider !== 'gongfeng' &&
          (createPrPushFirst || hostedReviewCreation?.blockedReason === 'needs_push')
        if (shouldPushBeforeCreate) {
          const ok = await pushBeforeCreatePullRequest()
          if (!ok) {
            showCreateError(
              translate(
                'sourceControl.createReviewFailure.pushFailed',
                'Push failed. Resolve the push error, then try again.'
              )
            )
            return
          }
          pushed = true
        }
        const createInput = {
          repoId: repo.id,
          repoOwnerExecutionHostId: target.executionHostId,
          provider: hostedReviewCreateProvider,
          ...(hostedReviewCreateProvider === 'gongfeng' && {
            expectedGongfeng: hostedReviewCreation?.gongfengCreateIdentity,
            gongfengFormOwner: hostedReviewCreation?.gongfengFormOwner
          }),
          base,
          head: normalizeHostedReviewHeadRef(branch),
          title,
          body: fields.body,
          draft: fields.draft && hostedReviewProviderSupportsDraft(hostedReviewCreateProvider),
          worktreePath,
          useTemplate: prCreationDefaults.useTemplate
        }
        if (prImageUploadPendingRef.current) {
          return
        }
        const result = stacked
          ? await createStackedHostedReview(repo.path, createInput)
          : await createHostedReview(repo.path, createInput)
        const panelShowsReview = () =>
          mountedRef.current && isCurrentCreateRequest() && target.isForeground('checks')
        if (result.ok) {
          if (!panelShowsReview() && hostedReviewCreateProvider !== 'gongfeng') {
            showHostedReviewReceipt(hostedReviewCreateProvider, result, activeWorktreeId)
          } else if (
            prCreationDefaults.openAfterCreate &&
            hostedReviewCreateProvider !== 'gongfeng' &&
            (hostedReviewCreateProvider !== 'gitlab' ||
              matchesCreatedGitLabReview(
                panelContextKey,
                panelContextKeyRef.current,
                result.number
              ))
          ) {
          ) {
            openAppHttpLink(result.url, { worktreeId: activeWorktreeId })
          }
          await handlePullRequestCreated(
            {
              provider: hostedReviewCreateProvider,
              number: result.number,
              ...('gongfeng' in result && { gongfeng: result.gongfeng }),
              url: result.url
            },
            target,
            panelShowsReview,
            { openAfterCreate: prCreationDefaults.openAfterCreate }
          )
          if (
            activePullRequestGenerationKey &&
            (hostedReviewCreateProvider !== 'gongfeng' || target.isCurrent())
          ) {
            updatePullRequestGenerationRecord(
              activePullRequestGenerationKey,
              clearPullRequestGenerationRequiresPushBeforeCreate
            )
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
              target,
              panelShowsReview,
              { existing: true }
            )
            if (
              activePullRequestGenerationKey &&
              (hostedReviewCreateProvider !== 'gongfeng' || target.isCurrent())
            ) {
              updatePullRequestGenerationRecord(
                activePullRequestGenerationKey,
                clearPullRequestGenerationRequiresPushBeforeCreate
              )
            }
            return
          }
        }
        // Stack registration can fail after PR creation; link the existing PR before reporting the stack error.
        if ('createdReview' in result && result.createdReview?.url) {
          const { number, url } = result.createdReview
          if (number) {
            await handlePullRequestCreated(
              { provider: hostedReviewCreateProvider, number, url },
              target,
              panelShowsReview
            )
          }
        }
        showCreateError(formatCreateError(result, pushed, hostedReviewCreateProvider))
      } catch (error) {
        showCreateError(localizedCreateException(error, hostedReviewCreateCopy.reviewLabel))
      } finally {
        if (createPrInFlightRef.current === requestContextKey) {
          createPrInFlightRef.current = null
          setIsCreatingPr(false)
          if (
            mountedRef.current &&
            panelContextKeyRef.current === requestContextKey &&
            target.isCurrent()
          ) {
            setGitStatusRefreshNonce((value) => value + 1)
          }
        }
      }
    },
    [
      activeWorktreePath,
      activeWorktreeId,
      activePullRequestGenerationKey,
      branch,
      createComposerOpen,
      createHostedReview,
      createStackedHostedReview,
      createPrPushFirst,
      handlePullRequestCreated,
      hostedReviewCreateCopy.reviewLabel,
      hostedReviewCreateProvider,
      hostedReviewCreation,
      mountedRef,
      panelContextKey,
      prBase,
      prImageUploadPendingRef,
      prBody,
      prCreationDefaults.openAfterCreate,
      prCreationDefaults.useTemplate,
      prDraft,
      prGenerating,
      prTitle,
      pushBeforeCreatePullRequest,
      repo,
      updatePullRequestGenerationRecord,
      setIsCreatingPr,
      setGitStatusRefreshNonce,
      createPrInFlightRef,
      panelContextKeyRef,
      setCreatePrError
    ]
  )
  const { handleCreatePullRequest } = useGenerateBeforeCreatePullRequest({
    aiGenerationEnabled: prAiGenerationEnabled,
    canCreate: createComposerOpen,
    createPullRequest,
    fields: { base: prBase, title: prTitle, body: prBody, draft: prDraft },
    fieldRevisions: prFieldRevisions,
    fieldsInitialized: pullRequestFieldsInitialized,
    fieldsAreSeedPlaceholders: prFieldsAreSeedPlaceholders,
    generatePullRequestFields: handleGeneratePullRequestFields,
    generationKey: activePullRequestGenerationKey,
    repo
  })
  return { handleCreatePullRequest }
}

export type ChecksPanelCreateReviewState = ReturnType<typeof useChecksPanelCreateReview>
