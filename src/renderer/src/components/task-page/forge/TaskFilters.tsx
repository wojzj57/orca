import { useRef } from 'react'
import { Search } from 'lucide-react'
import { RailPageViews, RailPageFilterButton } from '@/components/rail-page/RailPageToolbar'
import { RailPageRefreshButton } from '@/components/rail-page/RailPageHeader'
import { RailPageSearch } from '@/components/rail-page/RailPageSearch'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ForgeTaskKind,
  ForgeTaskProvider,
  ForgeTaskStateFilter
} from '../../../../../shared/work-items/forge-task'
import type { TaskPageGroups } from '../task-page-groups'
import { TaskPageListBands } from '../ListBands'
import { TaskPageRepositoryScope } from '../RepositoryScope'
import { forgeTaskViewQuery } from './forge-task-query'

type Props = {
  groups: TaskPageGroups
  model: Pick<TaskPageGroups['listOptions'], 'githubModeButtons'>
  provider: ForgeTaskProvider
  kind: ForgeTaskKind
  state: ForgeTaskStateFilter
  query: string
  loading: boolean
  onKind: (kind: ForgeTaskKind) => void
  onState: (state: ForgeTaskStateFilter) => void
  onQuery: (value: string) => void
  onRefresh: () => void
}

export function ForgeTaskFilters({
  groups,
  model,
  provider,
  kind,
  state,
  query,
  loading,
  onKind,
  onState,
  onQuery,
  onRefresh
}: Props) {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const issueLabel =
    model.githubModeButtons.find(({ id }) => id === 'issues')?.label ??
    t('auto.components.TaskPage.dfc0c79bd8', 'Issues')
  const reviewLabel = provider === 'cnb' ? 'PR' : 'MR'
  const stateOptions: { value: ForgeTaskStateFilter; label: string }[] = [
    { value: 'open', label: t('forgeTasks.state.open', 'Open') },
    { value: 'closed', label: t('forgeTasks.state.closed', 'Closed') },
    ...(kind === 'review'
      ? [
          { value: 'merged' as const, label: t('forgeTasks.state.merged', 'Merged') },
          ...(provider === 'cnb'
            ? [
                {
                  value: 'draft' as const,
                  label: t('auto.components.TaskPage.054bf695cc', 'Draft')
                }
              ]
            : [])
        ]
      : []),
    { value: 'all', label: t('auto.components.github.PRFilterDropdowns.anyState', 'Any') }
  ]
  return (
    <TaskPageListBands
      groups={groups}
      scope={<TaskPageRepositoryScope groups={groups} />}
      actions={
        <RailPageRefreshButton
          busy={loading}
          onRefresh={onRefresh}
          label={t('forgeTasks.refresh', 'Refresh tasks')}
        />
      }
      views={
        <RailPageViews<ForgeTaskKind>
          label={
            provider === 'cnb'
              ? t('auto.components.taskPage.cnb.sourceLabel', 'CNB')
              : t('gongfengTasks.name', 'Gongfeng')
          }
          value={kind}
          onValueChange={onKind}
          items={[
            { value: 'review', label: reviewLabel },
            { value: 'issue', label: issueLabel }
          ]}
        />
      }
      controls={
        <>
          <Popover>
            <PopoverTrigger asChild>
              <RailPageFilterButton activeCount={state === 'open' ? 0 : 1} />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56">
              <div
                role="group"
                aria-label={t('forgeTasks.state.label', 'State')}
                className="grid gap-1"
              >
                <span className="px-2 py-1 text-xs text-muted-foreground">
                  {t('forgeTasks.state.label', 'State')}
                </span>
                {stateOptions.map(({ value, label }) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={state === value ? 'secondary' : 'ghost'}
                    aria-pressed={state === value}
                    className="justify-start"
                    onClick={() => onState(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <RailPageSearch
            inputRef={inputRef}
            hasValue={Boolean(query) && query !== forgeTaskViewQuery(kind)}
          >
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={inputRef}
                data-forge-tasks-search-input=""
                value={query}
                onChange={(event) => onQuery(event.currentTarget.value)}
                placeholder={t('forgeTasks.search', 'Search by title or number')}
                aria-label={t('forgeTasks.search', 'Search by title or number')}
                density="compact"
                surface="background"
                inset="leadingIcon"
                className="h-7 w-[min(204px,36vw)]"
              />
            </div>
          </RailPageSearch>
        </>
      }
    />
  )
}
