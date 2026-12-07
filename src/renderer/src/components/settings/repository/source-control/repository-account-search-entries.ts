import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Translate } from '@/i18n/use-translate'
import { searchKeywordTranslator } from '../../search/settings-search-keywords'

export function getRepositoryGitHubAccountSearchEntry(repo: Repo, t: Translate) {
  const translateSearchKeyword = searchKeywordTranslator(t)
  return {
    title: t('auto.components.settings.repository.search.eefc3e51ef', 'GitHub account'),
    description: t(
      'auto.components.settings.repository.search.githubAccountDescription',
      'Bind a keyring gh login for this project’s GitHub API calls.'
    ),
    keywords: [
      repo.displayName,
      ...translateSearchKeyword('auto.components.settings.repository.search.9dc60d7f6d', 'github'),
      ...translateSearchKeyword(
        'auto.components.settings.repository.search.githubAccountKeyword',
        'github account'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.repository.search.ghAccount',
        'gh account'
      ),
      ...translateSearchKeyword('auto.components.settings.repository.search.login', 'login'),
      ...translateSearchKeyword('auto.components.settings.repository.search.token', 'token')
    ]
  }
}
