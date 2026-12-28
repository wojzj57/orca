import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import type { CnbCliLocation } from '../../shared/cnb/contracts/cnb-cli-contract'
import { cnbRepositoryWebUrl } from '../../shared/cnb/contracts/cnb-platform-reads'
import { isCanonicalCnbPullRequestNumber } from '../../shared/cnb/identity/cnb-pull-request'
import type { CnbRepository } from '../../shared/cnb/identity/cnb-repository'
import { scrubCnbChildTokenEnv } from '../../shared/cnb/git/cnb-git-credential-config'
import {
  applyCnbGitCredentialEnv,
  resolveCnbGitCredentialPolicy
} from '../cnb/execution/cnb-git-credential-policy'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type { ForgeReviewForBranchInput } from './forge-review-inputs'
import { getHostedReviewLocalGitOptions } from './hosted-review-git-options'

const LOOKUP_TIMEOUT_MS = 6_000
const MAX_REF_BYTES = 256 * 1024
const FULL_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
const HEAD_REF = /^(\S+)\trefs\/pull\/([1-9]\d*)\/head$/

export function uniqueCnbPullHeadRef(stdout: string, head: string): string | null {
  let matched: string | null = null
  for (const line of stdout.trimEnd().split(/\r?\n/)) {
    const ref = HEAD_REF.exec(line)
    if (!ref || !FULL_OID.test(ref[1]) || !isCanonicalCnbPullRequestNumber(ref[2])) {
      return null
    }
    if (ref[1].toLowerCase() === head) {
      if (matched !== null) {
        return null
      }
      matched = ref[2]
    }
  }
  return matched
}

export async function lookupLocalCnbPullHeadRef(
  input: ForgeReviewForBranchInput,
  repository: CnbRepository,
  location: CnbCliLocation
): Promise<string | null> {
  const head = input.currentHeadOid?.toLowerCase()
  const { wslDistro, admissionTier } = getHostedReviewLocalGitOptions(input)
  if (
    !head ||
    !FULL_OID.test(head) ||
    input.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    location.kind !== 'native' ||
    wslDistro ||
    parseWslUncPath(input.repoPath)
  ) {
    return null
  }

  try {
    const credential = await resolveCnbGitCredentialPolicy({ platform: process.platform })
    if (credential?.location !== 'native') {
      return null
    }
    const remote = `${cnbRepositoryWebUrl(repository)}.git`
    const policy = [
      '-c',
      'protocol.allow=never',
      '-c',
      'protocol.https.allow=always',
      '-c',
      'http.followRedirects=false',
      '-c',
      'http.extraHeader=',
      '-c',
      'core.askPass='
    ]
    const options = {
      cwd: input.repoPath,
      hostGit: true as const,
      timeout: LOOKUP_TIMEOUT_MS,
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      maxBuffer: MAX_REF_BYTES,
      ...(admissionTier ? { admissionTier } : {}),
      env: {
        ...applyCnbGitCredentialEnv(
          scrubCnbChildTokenEnv(process.env),
          credential,
          process.platform
        ),
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: '',
        SSH_ASKPASS: ''
      }
    }
    const effective = await gitExecFileAsync([...policy, 'ls-remote', '--get-url', remote], options)
    if (effective.stdout.trim() !== remote) {
      return null
    }
    const refs = await gitExecFileAsync(
      [...policy, 'ls-remote', '--refs', remote, 'refs/pull/*/head'],
      options
    )
    return uniqueCnbPullHeadRef(refs.stdout, head)
  } catch {
    return null
  }
}
