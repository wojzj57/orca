import { ArrowRight, ChevronDown, EllipsisVertical, ExternalLink, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { ForgeTaskKind } from '../../../../../shared/work-items/forge-task'

export function TaskRowActions({
  kind,
  url,
  onStart,
  onOpenWorkspace,
  onStartNewWorkspace,
  primaryAriaLabel,
  moreAriaLabel,
  starting = false
}: {
  kind: ForgeTaskKind
  url: string
  onStart?: () => void
  onOpenWorkspace?: () => void
  onStartNewWorkspace?: () => void
  primaryAriaLabel?: string
  moreAriaLabel?: string
  starting?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hasWorkspace = !!onOpenWorkspace
  const primaryAction = onOpenWorkspace ?? onStart
  const primaryLabel = hasWorkspace
    ? kind === 'review'
      ? t('auto.components.TaskPage.7753652524', 'Resume')
      : t('auto.components.TaskPage.606a85c774', 'Open')
    : t('auto.components.TaskPage.7d08e8be0f', 'Start')
  const startButton = (
    <Button
      type="button"
      variant={hasWorkspace ? 'default' : 'outline'}
      size="xs"
      data-contextual-tour-target="tasks-start-workspace"
      disabled={!primaryAction || starting}
      onClick={(event) => {
        event.stopPropagation()
        primaryAction?.()
      }}
      className="min-w-[72px]"
      aria-label={
        primaryAriaLabel ??
        (hasWorkspace
          ? t('auto.components.taskPage.forge.openAttachedWorkspace', 'Open attached workspace')
          : t('auto.components.TaskPage.9497f2787c', 'Start workspace'))
      }
    >
      {primaryLabel}
      <ArrowRight className="size-3" />
    </Button>
  )
  const menu = (
    <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
      {hasWorkspace && onStartNewWorkspace ? (
        <DropdownMenuItem onSelect={onStartNewWorkspace}>
          <Plus className="size-4" />
          {t('auto.components.TaskPage.b6329379ca', 'Start new workspace')}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onSelect={() => openAppHttpLink(url)}>
        <ExternalLink className="size-4" />
        {t('auto.components.TaskPage.c1d1600362', 'Open in browser')}
      </DropdownMenuItem>
    </DropdownMenuContent>
  )

  return (
    <div
      className="flex items-center justify-start gap-1 lg:justify-end"
      onKeyDown={(event) => event.stopPropagation()}
    >
      {kind === 'review' ? (
        <DropdownMenu modal={false}>
          <ButtonGroup>
            {startButton}
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant={hasWorkspace ? 'default' : 'outline'}
                size="icon-xs"
                onClick={(event) => event.stopPropagation()}
                aria-label={
                  moreAriaLabel ?? t('auto.components.TaskPage.66ae7330f6', 'More actions')
                }
              >
                <ChevronDown className="size-3" />
              </Button>
            </DropdownMenuTrigger>
          </ButtonGroup>
          {menu}
        </DropdownMenu>
      ) : (
        <>
          {startButton}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                onClick={(event) => event.stopPropagation()}
                className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                aria-label={
                  moreAriaLabel ?? t('auto.components.TaskPage.66ae7330f6', 'More actions')
                }
              >
                <EllipsisVertical className="size-4" />
              </button>
            </DropdownMenuTrigger>
            {menu}
          </DropdownMenu>
        </>
      )}
    </div>
  )
}
