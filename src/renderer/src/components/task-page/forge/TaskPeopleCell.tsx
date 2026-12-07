import { useEffect, useState } from 'react'
import { AtSign, Check, ChevronDown, Loader2, Search, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type {
  ForgeTask,
  ForgeTaskAction,
  ForgeTaskPerson
} from '../../../../../shared/work-items/forge-task'

type TaskPeopleCellProps = {
  item: ForgeTask
  personRole: 'assignee' | 'reviewer'
  pending?: boolean
  onUpdate: (action: ForgeTaskAction) => Promise<void>
  onSearchPeople?: (query: string) => Promise<ForgeTaskPerson[]>
}


type ForgeTaskPersonToggle = {
  onUpdate: (action: ForgeTaskAction) => Promise<void>
  personRole: 'assignee' | 'reviewer'
  person: ForgeTaskPerson
  remove: boolean
  setError: (error: string | null) => void
  setUpdatingId: (id: string | null) => void
}

async function toggleForgeTaskPerson({
  onUpdate,
  personRole,
  person,
  remove,
  setError,
  setUpdatingId
}: ForgeTaskPersonToggle): Promise<void> {
  setUpdatingId(person.id)
  setError(null)
  try {
    await onUpdate({ kind: personRole, personId: person.id, remove })
  } catch (reason) {
    setError(reason instanceof Error ? reason.message : String(reason))
  } finally {
    setUpdatingId(null)
  }
}

export function ForgeTaskPeopleCell({
  item,
  personRole,
  pending = false,
  onUpdate,
  onSearchPeople
}: TaskPeopleCellProps): React.JSX.Element {
  const t = useTranslate()
  const people = personRole === 'assignee' ? item.assignees : item.reviewers
  const canEdit =
    item.actions?.[personRole === 'assignee' ? 'assignees' : 'reviewers'] && onSearchPeople
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ForgeTaskPerson[]>([])
  const [searching, setSearching] = useState(false)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !onSearchPeople) {
      return
    }
    let current = true
    setSearching(true)
    setError(null)
    const timer = window.setTimeout(() => {
      void onSearchPeople(query.trim())
        .then((users) => {
          if (current) {
            setResults(users)
          }
        })
        .catch((reason: unknown) => {
          if (current) {
            setError(reason instanceof Error ? reason.message : String(reason))
          }
        })
        .finally(() => {
          if (current) {
            setSearching(false)
          }
        })
    }, 200)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [open, onSearchPeople, query])

  const currentPeople = people ?? []
  const selectedIds = new Set(currentPeople.map((person) => person.id))
  const canRemove = personRole !== 'assignee' || item.actions?.removeAssignees !== false
  const title =
    personRole === 'assignee'
      ? t('auto.components.TaskPage.8aba10579d', 'Assignees')
      : t('auto.components.TaskPage.f6fa3c97d0', 'Reviewers')
  const summary =
    currentPeople.length > 0
      ? currentPeople.map((person) => person.name || person.login).join(', ')
      : '–'

  const toggle = (person: ForgeTaskPerson, remove: boolean): Promise<void> => {
    if (pending || updatingId || (remove && !canRemove)) {
      return Promise.resolve()
    }
    return toggleForgeTaskPerson({
      onUpdate,
      personRole,
      person,
      remove,
      setError,
      setUpdatingId
    })
  }

  if (!canEdit) {
    return (
      <span className="truncate text-xs text-muted-foreground" title={summary}>
        {summary}
      </span>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-2xs text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${title}: ${summary}`}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <span className="truncate">{summary}</span>
          <ChevronDown className="size-3 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-64"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <p className="px-1 pb-2 text-xs font-medium">{title}</p>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1.5 left-2 size-3.5 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('auto.components.taskPage.forge.searchPeople', 'Search people')}
            density="compact"
            inset="leadingIcon"
          />
        </div>
        {error && (
          <p role="alert" className="px-1 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="mt-2 max-h-52 overflow-y-auto scrollbar-sleek">
          {searching ? (
            <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {t('forgeTasks.loading', 'Loading…')}
            </div>
          ) : results.length === 0 && currentPeople.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              {t('auto.components.taskPage.forge.noPeople', 'No people found')}
            </p>
          ) : (
            [...currentPeople, ...results.filter((person) => !selectedIds.has(person.id))].map(
              (person) => {
                const selected = selectedIds.has(person.id)
                return (
                  <Button
                    key={person.id}
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="flex h-8 w-full justify-start text-left"
                    disabled={pending || updatingId !== null || (selected && !canRemove)}
                    onClick={() => void toggle(person, selected)}
                  >
                    {updatingId === person.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : selected ? (
                      <Check className="size-3.5" />
                    ) : person.typed ? (
                      <AtSign className="size-3.5" />
                    ) : (
                      <X className="size-3.5 opacity-0" />
                    )}
                    <span className="min-w-0 truncate">
                      {person.typed && !selected
                        ? t(
                            'auto.components.taskPage.forge.useUsername',
                            'Use username {{username}}',
                            {
                              username: person.login
                            }
                          )
                        : person.name || person.login}
                    </span>
                  </Button>
                )
              }
            )
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
