import type { TaskPageGroups } from './task-page-groups'
import { TaskPageListChrome } from './ListChrome'
import { TaskPageContent } from './Content'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { ForgeTaskPage } from './forge/TaskPage'
export function TaskPageFrame({ groups }: { groups: TaskPageGroups }): React.JSX.Element | null {
  const { taskSource } = groups.sourceState
  if (taskSource === 'cnb' || taskSource === 'gongfeng') {
    return (
      <ForgeTaskPage
        key={taskSource}
        groups={groups}
        model={groups.forgeModel}
        provider={taskSource}
      />
    )
  }
  return (
    <RailPage>
      <TaskPageListChrome groups={groups} />
      <RailPageBody>
        <TaskPageContent groups={groups} />
      </RailPageBody>
    </RailPage>
  )
}
