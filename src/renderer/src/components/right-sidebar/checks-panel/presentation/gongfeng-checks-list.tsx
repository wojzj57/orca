import React from 'react'
import { assignUniqueListKeys } from '@/components/pull-request-page/checks/details-list-keys'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  GongfengChecks,
  GongfengErrorCode,
  GongfengResult
} from '../../../../../../shared/gongfeng/gongfeng-contracts'
import type { PRCheckDetail } from '../../../../../../shared/github/checks/check-types'
import { gongfengCheckToPRCheckDetail } from './gongfeng-check-presentation'
import { ChecksList } from './checks-list'

export type GongfengChecksRead =
  | GongfengResult<GongfengChecks>
  | { ok: false; error: 'missing-head' | 'missing-branch' }
  | null

function checkErrorText(
  error: GongfengErrorCode | 'missing-head' | 'missing-branch',
  t: Translate
): string {
  switch (error) {
    case 'missing-branch':
      return t('gongfeng.checks.missingBranch', 'The remote source branch could not be found.')
    case 'missing-head':
      return t('gongfeng.checks.missingHead', 'The remote source commit could not be verified.')
    case 'identity-mismatch':
      return t(
        'gongfeng.checks.changed',
        'The merge request or source commit changed. Refresh to read its checks.'
      )
    case 'forbidden':
      return t(
        'gongfeng.checks.forbidden',
        'This account cannot read checks for the source project.'
      )
    case 'signed-out':
      return t(
        'gongfeng.checks.signedOut',
        'Sign in with the Gongfeng CLI on the repository host, then refresh.'
      )
    case 'not-found':
      return t('gongfeng.checks.notFound', 'The merge request or its source branch is unavailable.')
    case 'disconnected':
      return t('gongfeng.checks.disconnected', 'The repository host is disconnected.')
    case 'network':
      return t(
        'gongfeng.checks.network',
        'Could not reach Gongfeng. Check the connection and refresh.'
      )
    case 'timeout':
      return t('gongfeng.checks.timeout', 'The Gongfeng checks request timed out.')
    case 'unsupported-runtime':
    case 'unsupported-scope':
      return t(
        'gongfeng.checks.unsupported',
        'This repository host does not support Gongfeng checks.'
      )
    case 'cli-missing':
    case 'cli-incompatible':
      return t(
        'gongfeng.checks.cli',
        'A compatible Gongfeng CLI is required on the repository host.'
      )
    case 'invalid-input':
    case 'invalid-response':
    case 'limit':
    case 'not-gongfeng':
    case 'unavailable':
      return t('gongfeng.checks.unavailable', 'Could not read Gongfeng checks.')
  }
}

export function GongfengChecksList({
  read,
  worktreeId,
  contextKey
}: {
  read: GongfengChecksRead
  worktreeId: string
  contextKey: string
}) {
  const t = useTranslate()
  const { checks, descriptions, getProviderRowKey } = React.useMemo(() => {
    const descriptions = new Map<PRCheckDetail, string | null>()
    const rowKeyByCheck = new Map<PRCheckDetail, string>()
    if (read?.ok) {
      const keyedChecks = assignUniqueListKeys(read.value.checks, (check) =>
        check.id != null
          ? String(check.id)
          : JSON.stringify([check.name, check.status, check.url, check.description])
      )
      for (const { item: check, key } of keyedChecks) {
        const detail = gongfengCheckToPRCheckDetail(check)
        descriptions.set(detail, check.description)
        rowKeyByCheck.set(detail, key)
      }
    }
    return {
      checks: [...descriptions.keys()],
      descriptions,
      getProviderRowKey: (check: PRCheckDetail) => rowKeyByCheck.get(check)
    }
  }, [read])
  return (
    <section className="space-y-2 pb-3 pt-2 text-xs" aria-busy={read === null}>
      <h3 className="px-3 font-semibold text-foreground">
        {t('gongfeng.checks.heading', 'Checks')}
      </h3>
      {read === null ? (
        <p role="status" className="px-3 text-muted-foreground">
          {t('gongfeng.checks.loading', 'Loading checks…')}
        </p>
      ) : !read.ok ? (
        <p role="status" className="px-3 text-muted-foreground">
          {checkErrorText(read.error, t)}
        </p>
      ) : (
        <>
          <code className="mx-3 text-muted-foreground" title={read.value.headSha}>
            {read.value.headSha.slice(0, 12)}
          </code>
          <ChecksList
            checks={checks}
            checksError={null}
            checksLoading={false}
            checksRead
            showInlineDetails={false}
            checkDetailsContextKey={contextKey}
            worktreeId={worktreeId}
            display={{
              showTruncationNotice: false,
              emptyCopy: t('gongfeng.checks.none', 'No checks reported for this commit.'),
              getProviderRowKey,
              renderRowDetail: (check) => {
                const description = descriptions.get(check)
                return (
                  <>
                    {description ? (
                      <p className="whitespace-pre-wrap break-words px-3 pb-1 pl-[26px] text-[11px] text-muted-foreground">
                        {description}
                      </p>
                    ) : null}
                    {!check.url ? (
                      <p className="px-3 pb-1.5 pl-[26px] text-[11px] text-muted-foreground">
                        {t('gongfeng.checks.noLog', 'No log available.')}
                      </p>
                    ) : null}
                  </>
                )
              }
            }}
          />
        </>
      )}
    </section>
  )
}
