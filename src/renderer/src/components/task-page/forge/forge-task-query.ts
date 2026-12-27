import type { CnbTaskFilters } from '@/runtime/repository-cnb/cnb-forge-task-client'
import type {
  ForgeTaskKind,
  ForgeTaskProvider,
  ForgeTaskStateFilter
} from '../../../../../shared/work-items/forge-task'
import { parseTaskQuery, serializeTaskQuery } from '../../../../../shared/work-items/task-query'
import { tokenizeSearchQueryWithRaw } from '../../../../../shared/work-items/search-query-tokens'

function parse(value: string) {
  return parseTaskQuery(value.replace(/\bis:mr\b/gi, 'is:pr'))
}

export function forgeTaskViewQuery(
  kind: ForgeTaskKind,
  state: ForgeTaskStateFilter = 'open',
  existing = ''
): string {
  const draft = state === 'draft'
  return serializeTaskQuery({
    ...parse(existing),
    scope: kind === 'review' ? 'pr' : 'issue',
    state: draft ? 'open' : state,
    draft
  })
}

export function readForgeTaskQuery(
  value: string,
  fallbackKind: ForgeTaskKind,
  provider: ForgeTaskProvider
) {
  const parsed = parse(value)
  const activeKind =
    parsed.scope === 'pr' ? 'review' : parsed.scope === 'issue' ? 'issue' : fallbackKind
  const state: ForgeTaskStateFilter = parsed.draft ? 'draft' : (parsed.state ?? 'open')
  // The shared tokenizer now returns raw tokens; free-text filtering reads their values.
  const freeText = tokenizeSearchQueryWithRaw(parsed.freeText).map((token) => token.value)
  const unsupportedQualifiers = [
    ...(provider === 'gongfeng'
      ? [
          ...parsed.authors.map((author) => `author:${author}`),
          ...(parsed.assignee ? [`assignee:${parsed.assignee}`] : []),
          ...(parsed.reviewRequested ? [`review-requested:${parsed.reviewRequested}`] : []),
          ...parsed.labels.map((label) => `label:${label}`),
          ...(parsed.draft ? ['is:draft'] : [])
        ]
      : []),
    ...(parsed.reviewedBy ? [`reviewed-by:${parsed.reviewedBy}`] : []),
    ...freeText.filter((token) => /^[a-z][\w-]*:/i.test(token))
  ]
  const searchText = freeText.filter((token) => !/^[a-z][\w-]*:/i.test(token))
  const cnbFilters: CnbTaskFilters | undefined =
    provider === 'cnb'
      ? {
          keyword:
            activeKind === 'issue'
              ? searchText.filter((token) => !/^#?\d+$/.test(token)).join(' ') || undefined
              : undefined,
          authors: parsed.authors,
          assignees: parsed.assignee ? [parsed.assignee] : undefined,
          reviewers: parsed.reviewRequested ? [parsed.reviewRequested] : undefined,
          labels: parsed.labels
        }
      : undefined
  const pageSearch =
    searchText.length > 0 &&
    (provider === 'gongfeng' ||
      activeKind === 'review' ||
      searchText.some((token) => /^#?\d+$/.test(token)))
  return { activeKind, state, searchText, cnbFilters, unsupportedQualifiers, pageSearch }
}
