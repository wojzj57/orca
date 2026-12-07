import type { HostedReviewProvider } from './hosted-review-contracts'

export type HostedReviewCreationProvider =
  | 'github'
  | 'gitlab'
  | 'bitbucket'
  | 'azure-devops'
  | 'gongfeng'
  | 'gitea'

// Accept arbitrary wire strings so newer hosts’ unknown provider tokens fail the creation gate safely.
export function supportsHostedReviewCreation(
  provider: string | null | undefined,
  client: 'desktop' | 'mobile' = 'desktop'
): provider is HostedReviewCreationProvider {
  return (
    provider === 'github' ||
    provider === 'gitlab' ||
    provider === 'bitbucket' ||
    provider === 'azure-devops' ||
    (provider === 'gongfeng' && client === 'desktop') ||
    provider === 'gitea'
  )
}

export function resolveHostedReviewCreationProvider(
  provider: HostedReviewProvider | null | undefined
): HostedReviewCreationProvider {
  return supportsHostedReviewCreation(provider) ? provider : 'github'
}
