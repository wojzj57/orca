import { useCallback, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useShallow } from '@/store/shallow'
import { useProjectHostSetupProjection } from '@/store/projects/use-project-host-setup-projection'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { getProjectGroupingSettings } from '#shared/project/grouping/project-grouping-settings'
import type { UnifiedSidebarView } from '#shared/settings/unified-sidebar-view'
import { filterProjectGroupsForVisibleHosts } from '#shared/sidebar-list/hosts/host-filtering'
import {
  selectPendingWorktreeCreationKeys,
  toPendingCreationRefs
} from '../../worktree-list/listing/pending-worktree-creation-keys'
import { useFrontThreadKey } from '../use-front-thread-key'
import { plainTerminalKey } from './plain-terminal-threads'
import { arrangeThreadListProjects } from './thread-list-projects'
import { createThreadOrder, threadSortTime } from './thread-sort'
import {
  buildThreadListRows,
  createThreadListRowsBuilder,
  type ThreadListRowsBuilder
} from './unified-thread-rows'
import type { useListedThreads } from './use-listed-threads'
import { useThreadListLanes } from './use-thread-list-lanes'

/** The thread list's rows, and `build` for the same rows under other folds. */
export function useThreadListRows(
  list: ReturnType<typeof useListedThreads>,
  view: UnifiedSidebarView
) {
  const t = useTranslate()
  const { active, snoozed, archived, workspaces, shownWorkspaces, repoMap, present } = list
            shownWorkspaces,
            offlineCopies
          }),
        opened,
        openMore
      ),
    [
      ordered,
      live,
      present,
      arranged,
      snoozed,
      archived,
      records,
      workspaces,
      pending,
      t,
      threadGroupBy,
      lanes,
      opened,
      openMore,
      frontKey,
      shownWorkspaces,
      offlineCopies
    ]
  )
  const rows = useMemo(() => build(folded), [build, folded])
  return { rows, build, folded, frontKey, toggleMore }
}
