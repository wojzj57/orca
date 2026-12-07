import { foldWwwHostAlias, normalizeForgeWebHost } from './git-remote-host-alias'

export type PublicForgeProvider =
  | 'github'
  | 'gitlab'
  | 'bitbucket'
  | 'azure-devops'
  | 'gitea'
  | 'gongfeng'
  | 'cnb'

/** Ownership only: callers retain their original endpoint and persisted host identity. */
export function getPublicForgeProviderForHost(host: string): PublicForgeProvider | null {
  if (host.trim().toLowerCase().replace(/:\d+$/, '') === 'git.woa.com') {
    return 'gongfeng'
  }
  const hostname = normalizeForgeWebHost(foldWwwHostAlias(host).replace(/:\d+$/, ''))
  if (hostname === 'github.com' || hostname === 'ghe.com' || hostname.endsWith('.ghe.com')) {
    return 'github'
  }
  if (hostname === 'gitlab.com') {
    return 'gitlab'
  }
  if (hostname === 'bitbucket.org') {
    return 'bitbucket'
  }
  if (
    hostname === 'dev.azure.com' ||
    hostname.endsWith('.dev.azure.com') ||
    hostname.endsWith('.visualstudio.com')
  ) {
    return 'azure-devops'
  }
  if (hostname === 'codeberg.org') {
    return 'gitea'
  }
  // CNB identification only; file/commit link generators stay on their supported providers.
  return hostname === 'cnb.cool' ? 'cnb' : null
}
