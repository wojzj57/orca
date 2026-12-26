import type { GitAdmissionTier } from '../../shared/rpc-contract/source-control/git-admission-tier-params'
import type { GhAccountBinding } from '../../shared/github/accounts/account-binding'
import {
  gongfengCheckoutStore,
  type GongfengCheckoutStore
} from '../gongfeng/gongfeng-checkout-paths'
import type { resolveCnbPlatformLocationForRepo } from '../cnb/orchestration/cnb-platform-location'

export type CnbHostedReviewPlatformScope = ReturnType<typeof resolveCnbPlatformLocationForRepo>

export type HostedReviewLocalGitOptions = {
  [gongfengCheckoutStore]?: GongfengCheckoutStore
  gongfengScope?: { distro: string; wakeWslDistro?: boolean } | 'unavailable'
  wslDistro?: string
  admissionTier?: GitAdmissionTier
  ghAccount?: GhAccountBinding
}

export type HostedReviewExecutionOptions = {
  localGitExecOptions?: HostedReviewLocalGitOptions
  cnbPlatformScope?: CnbHostedReviewPlatformScope
  /** Configured Orca shared links are clean only when untracked real symlinks, never user files. */
  sharedLinks?: { repoPath: string; paths: readonly string[] }
}

export function hostedReviewReadExecutionOptions(
  options: HostedReviewExecutionOptions | undefined,
  wakeWslDistro: boolean
): HostedReviewExecutionOptions | undefined {
  const scope = options?.localGitExecOptions?.gongfengScope
  return scope && scope !== 'unavailable'
    ? {
        ...options,
        localGitExecOptions: {
          ...options?.localGitExecOptions,
          gongfengScope: { ...scope, wakeWslDistro }
        }
      }
    : options
}

export function getHostedReviewLocalGitOptions(
  options: HostedReviewExecutionOptions = {}
): HostedReviewLocalGitOptions {
  const wslDistro = options.localGitExecOptions?.wslDistro
  const admissionTier = options.localGitExecOptions?.admissionTier
  const ghAccount = options.localGitExecOptions?.ghAccount
  return {
    ...(options.localGitExecOptions?.[gongfengCheckoutStore] && {
      [gongfengCheckoutStore]: options.localGitExecOptions[gongfengCheckoutStore]
    }),
    ...(options.localGitExecOptions?.gongfengScope && {
      gongfengScope: options.localGitExecOptions.gongfengScope
    }),
    ...(wslDistro ? { wslDistro } : {}),
    ...(admissionTier ? { admissionTier } : {}),
    ...(ghAccount ? { ghAccount } : {})
  }
}

export function hasHostedReviewLocalGitOptions(
  options: HostedReviewExecutionOptions = {}
): boolean {
  return Object.keys(getHostedReviewLocalGitOptions(options)).length > 0
}
