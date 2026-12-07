import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ChecksPanelEmptyContentModel } from './empty-content-props'

export function CnbChecksPanelEmptyContent({ model }: { model: ChecksPanelEmptyContentModel }) {
  const t = useTranslate()
  const isLoading = model.isRefreshing || model.cnbReviewLookupPending
  const failure =
    model.manualRefreshError ??
    (model.hostedReviewFetchedAt === undefined ? model.cnbReviewLookupError : undefined)
  return (
    <div className="px-4 py-6">
      <div className="text-sm font-medium text-foreground">
        {isLoading
          ? t('checksPanel.cnb.lookup', 'Looking for a CNB pull request…')
          : failure
            ? t('auto.components.status.bar.tooltip.e740f92596', 'Refresh failed')
            : t('checksPanel.cnb.empty', 'No CNB pull request for this branch')}
      </div>
      {!isLoading && failure ? (
        <div role="alert" className="mt-1 text-xs text-muted-foreground">
          {failure}
        </div>
      ) : null}
      <Button
        size="xs"
        variant="outline"
        className="mt-3"
        disabled={isLoading}
        onClick={() => void model.handleRefresh()}
      >
        {t('auto.components.right.sidebar.ChecksPanel.7f4489f370', 'Refresh')}
      </Button>
    </div>
  )
}
