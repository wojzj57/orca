import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { ForgeTaskSource } from './use-forge-task-list'

export function taskError(t: Translate, code: string): string {
  switch (code) {
    case 'forbidden':
    case 'scope_denied':
    case 'cnb_forbidden':
      return t(
        'forgeTasks.errors.forbidden',
        'Your account does not have permission for this action.'
      )
    case 'cli-missing':
    case 'signed-out':
    case 'cnb_cli_missing':
    case 'cnb_login_required':
    case 'cnb_authentication_failed':
      return t('forgeTasks.errors.account', 'Check the connection under Settings → Integrations.')
    case 'disconnected':
    case 'network':
    case 'cnb_target_unavailable':
    case 'cnb_transport_failed':
      return t('forgeTasks.errors.connection', 'Reconnect the host or check the network and retry.')
    case 'identity-mismatch':
    case 'cnb_scope_identity_changed':
    case 'cnb_project_changed':
      return t('forgeTasks.errors.changed', 'The source changed. Refresh the task before retrying.')
    default:
      return t('forgeTasks.errors.unavailable', 'The provider could not complete the request.')
  }
}

export function ForgeTaskListNotices({
  providerName,
  unresolved,
  errors,
  pending,
  onRetry
}: {
  providerName: string
  unresolved: Repo[]
  errors: { source: ForgeTaskSource; error: string }[]
  pending: boolean
  onRetry: (key: string) => void
}) {
  const t = useTranslate()
  return (
    <>
      {unresolved.map((repo) => (
        <div
          className="rail-page-row-gutter border-b border-border/50 bg-muted/40 py-3 text-sm text-muted-foreground"
          key={repo.id}
          role="status"
        >
          {t('forgeTasks.noSource', 'No {{provider}} source detected for {{project}}.', {
            provider: providerName,
            project: repo.displayName
          })}
        </div>
      ))}
      {errors.map(({ source, error }) => (
        <div
          className="rail-page-row-gutter flex items-center justify-between gap-3 border-b border-border/50 bg-destructive/10 py-3 text-sm text-destructive"
          key={source.key}
          role="alert"
        >
          <span>
            {t('forgeTasks.loadFailed', 'Could not load {{project}}. {{reason}}', {
              project: source.repo.displayName,
              reason: taskError(t, error)
            })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => onRetry(source.key)}
          >
            {t('auto.components.TaskPage.0bfbf62f75', 'Retry')}
          </Button>
        </div>
      ))}
    </>
  )
}

export function ForgeTaskListEmpty({
  providerName,
  hasSources,
  searchMore
}: {
  providerName: string
  hasSources: boolean
  searchMore: boolean
}) {
  const t = useTranslate()
  return (
    <div className="px-4 py-10 text-center text-sm text-muted-foreground">
      {!hasSources
        ? t('forgeTasks.empty.noProjects', 'Select a {{provider}} repository to see its tasks.', {
            provider: providerName
          })
        : searchMore
          ? t(
              'forgeTasks.empty.searchMore',
              'No matches on loaded pages. Continue to the next page to search more tasks.'
            )
          : t('forgeTasks.empty.noMatch', 'No tasks match your search or filters.')}
    </div>
  )
}
