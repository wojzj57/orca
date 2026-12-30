import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { VirtualizedList } from '@/components/ui/virtualized-list'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openHeaderCreateComposer } from '@/lib/workspace/creation/header-create-workspace-target'
import { selectWorktreeCreationSurfaceShown } from '@/lib/workspace/creation/worktree-creation-surface'
import { useShallow } from '@/store/shallow'
import {
  useAppStoreFields,
  useAppStoreFieldsWhen,
  useAppStoreKey
} from '@/store/use-app-store-keys'
import {
  AppStateViewContext,
  createPausedAppStateView,
  type AppStateView
} from '@/store/retained-views/app-state-view'
import { selectWorkspaceListOpen } from '@/components/app-rail/app-rail-layout'
import {
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '#shared/execution-host/execution-host'
import { isThreadHomeWorktree } from '#shared/folder-workspaces/thread-home-worktree'
import { getWorktreeHostIdentity } from '#shared/worktree/host-qualified-identity'
import { unifiedSidebarView, type UnifiedSidebarView } from '#shared/settings/unified-sidebar-view'
import {
  handleOpenRepoSettings,
  handleOpenWorktreeVisibility,
  handleRemoveProject
} from '../../worktree-list/rows/project-header-commands'
import { ProjectsCollapseAllButton } from '../../worktree-list/controls/ProjectsCollapseAllButton'
import { getWorktreeCardSurfaceInset } from '../../worktree-list/rows/indentation'
import { PendingWorktreeRow } from '../../worktree-list/rows/PendingWorktreeRow'
import { SidebarWorktreeListDialogs } from '../../worktree-list/rows/ProjectGroupDialogs'
import { useProjectGroupDialogs } from '../../worktree-list/rows/use-project-group-dialogs'
import { useRepoHeaderProjectActions } from '../../worktree-list/viewport/use-repo-header-project-actions'
import { SidebarLoadingStatus } from '../../SidebarLoadingStatus'
import { finishCustomSnooze } from '../snooze/custom-snooze-request'
import { CustomSnoozeDialogHost } from '../snooze/CustomSnoozeDialog'
import { useAdvanceAfterSnooze } from '../snooze/use-advance-after-snooze'
import { ThreadListMotion } from './ThreadListMotion'
import { selectWslBridgeOfflineHeaderRepo } from '@/components/wsl-move/wsl-bridge-offline'
import type { Repo } from '#shared/repository/repo-types'
import type { Worktree } from '#shared/worktree/types'
import { isSameRepoRow } from '@/store/repos/repo-host-identity'
import type { ThreadWslMark } from './ThreadWslMarks'
import { useStoppedWslRepos } from './use-stopped-wsl-repos'
import { UnifiedThreadGroupHeader } from './UnifiedThreadGroupHeader'
import { UnifiedThreadRow } from './UnifiedThreadRow'
import { ThreadListMoreLine, ThreadListWorkspaceRow } from './UnifiedThreadListLines'
import {
            groupBy={view.threadGroupBy}
            frontKey={frontKey}
          >
            {renderRows(section.threads, scrollElement)}
          </ThreadListMotion>
        </div>
      </div>
    ) : null
  return (
    <>
      <CustomSnoozeDialogHost />
      {collapseTarget && collapse.toggle
        ? createPortal(
            <ProjectsCollapseAllButton
              allCollapsed={collapse.allCollapsed}
              onToggle={collapse.toggle}
            />,
            collapseTarget
          )
        : null}
      <SidebarWorktreeListDialogs
        dialogs={groupDialogs}
        repos={repos}
        suppressExternalWorktreeInboxRepoKey={null}
        setSuppressExternalWorktreeInboxRepoKey={nothing}
        newExternalWorktreeInboxActionState={noInboxActions}
        onConfirmSuppressExternalWorktreeInbox={nothing}
        onOpenWorktreeVisibility={handleOpenWorktreeVisibility}
      />
      <DrawnRows view={rowsView}>
        <div
          ref={setScroller}
          data-unified-thread-list=""
          data-thread-workspaces=""
          // A row focused by key stops under the pinned heading.
          className={cn(SCROLLER_CLASS_NAME, 'flex-1 scroll-pt-7.5 pb-2')}
        >
          <ThreadListMotion
            scroller={scroller}
            rows={listed}
            active={list.active}
            snoozed={motionSnoozes}
            archived={list.archived}
            groupBy={view.threadGroupBy}
            frontKey={frontKey}
          >
            {rows.length === 0 ? (
              <p className="py-1.5 pr-4 pl-3 text-[11px] text-muted-foreground">
                {t('threads.none', 'No threads yet. Start an agent in a workspace to see it here.')}
              </p>
            ) : null}
            {renderRows(listed, scroller)}
          </ThreadListMotion>
        </div>
        {sections.snoozed || sections.done ? (
          // Each open section gets its share of the height, and what one leaves goes to the other.
          <div className="grid max-h-1/2 shrink-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,auto)_auto_minmax(0,auto)] border-t border-worktree-sidebar-section-divider pt-1">
            {renderSection(sections.snoozed, snoozedScroller, setSnoozedScroller, {
              'data-thread-list-snoozed': ''
            })}
            {renderSection(sections.done, doneScroller, setDoneScroller, {
              'data-thread-list-done': ''
            })}
          </div>
        ) : null}
      </DrawnRows>
    </>
  )
}
