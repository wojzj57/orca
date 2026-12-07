import type { CnbPlatformReadParams } from './cnb-platform-read-data'

/** Every argv is a fixed allowlist; repo/number/state/page never come from cwd or a shell. */
export function argvForCnbPlatformRead(params: CnbPlatformReadParams): string[] {
  const repository = params.repository.path
  switch (params.operation) {
    case 'list-issues':
      if (params.state === 'all') {
        throw new Error('CNB issue list requires separate open and closed queries for all issues')
      }
      return [
        'issues',
        'list-issues',
        '--repo',
        repository,
        ...(params.state ? ['--state', params.state] : []),
        ...(params.page ? ['--page', String(params.page)] : []),
        ...(params.pageSize ? ['--page-size', String(params.pageSize)] : []),
        ...(params.keyword ? ['--keyword', params.keyword] : []),
        ...(params.authors?.length ? ['--authors', params.authors.join(',')] : []),
        ...(params.assignees?.length ? ['--assignees', params.assignees.join(',')] : []),
        ...(params.labels?.length ? ['--labels', params.labels.join(',')] : []),
        '--order-by',
        '-created_at',
        '--verbose'
      ]
    case 'get-issue':
      return ['issues', 'get-issue', '--repo', repository, '--number', params.number, '--verbose']
    case 'list-issue-comments':
      return [
        'issues',
        'list-issue-comments',
        '--repo',
        repository,
        '--number',
        params.number,
        '--page',
        '1',
        '--page-size',
        '100',
        '--verbose'
      ]
    case 'list-pulls':
      if (params.state === 'merged') {
        throw new Error('CNB merged pull requests require filtering the closed pull request list')
      }
      return [
        'pulls',
        'list-pulls',
        '--repo',
        repository,
        ...(params.state ? ['--state', params.state] : []),
        ...(params.page ? ['--page', String(params.page)] : []),
        ...(params.pageSize ? ['--page-size', String(params.pageSize)] : []),
        ...(params.authors?.length ? ['--authors', params.authors.join(',')] : []),
        ...(params.assignees?.length ? ['--assignees', params.assignees.join(',')] : []),
        ...(params.reviewers?.length ? ['--reviewers', params.reviewers.join(',')] : []),
        ...(params.labels?.length ? ['--labels', params.labels.join(',')] : []),
        '--verbose'
      ]
    case 'get-pull':
      return ['pulls', 'get-pull', '--repo', repository, '--number', params.number, '--verbose']
    case 'list-pull-comments':
      return [
        'pulls',
        'list-pull-comments',
        '--repo',
        repository,
        '--number',
        params.number,
        '--page',
        '1',
        '--page-size',
        '100',
        '--verbose'
      ]
    case 'list-pull-files':
      return [
        'pulls',
        'list-pull-files',
        '--repo',
        repository,
        '--number',
        params.number,
        '--verbose'
      ]
    case 'list-pull-commit-statuses':
      return [
        'pulls',
        'list-pull-commit-statuses',
        '--repo',
        repository,
        '--number',
        params.number,
        '--verbose'
      ]
    case 'set-issue-state':
      return [
        'issues',
        'update-issue',
        '--repo',
        repository,
        '--number',
        params.number,
        '--state',
        params.state,
        '--state-reason',
        params.state === 'open' ? 'reopened' : 'completed',
        '--verbose'
      ]
    case 'add-issue-assignee':
    case 'remove-issue-assignee':
      return [
        'issues',
        params.operation === 'add-issue-assignee'
          ? 'post-issue-assignees'
          : 'delete-issue-assignees',
        '--repo',
        repository,
        '--number',
        params.number,
        '--assignees',
        params.person,
        '--verbose'
      ]
    case 'add-pull-reviewer':
    case 'remove-pull-reviewer':
      return [
        'pulls',
        params.operation === 'add-pull-reviewer' ? 'post-pull-reviewers' : 'delete-pull-reviewers',
        '--repo',
        repository,
        '--number',
        params.number,
        '--reviewers',
        params.person,
        '--verbose'
      ]
  }
}
