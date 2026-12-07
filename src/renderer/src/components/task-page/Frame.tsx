import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import { TaskPageListChrome } from './ListChrome'
import { TaskPageContent } from './Content'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { ForgeTaskPage } from './forge/TaskPage'
export function TaskPageFrame({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  if (model.taskSource === 'cnb' || model.taskSource === 'gongfeng') {
    return <ForgeTaskPage key={model.taskSource} model={model} provider={model.taskSource} />
  }
  return (
    <RailPage>
      <TaskPageListChrome model={model} />
      <RailPageBody>
        <TaskPageContent model={model} />
      </RailPageBody>
    </RailPage>
  )
}
