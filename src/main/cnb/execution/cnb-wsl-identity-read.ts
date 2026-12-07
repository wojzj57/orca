import { runWslProcess } from '../../wsl/execution/wsl-runner'
import type { CnbAccountIdentity } from '../../../shared/cnb/contracts/cnb-global-account'
import type { CnbWslExecutionLocation } from './cnb-wsl-discovery'

const IDENTITY_TIMEOUT_MS = 10_000

const GUEST_IDENTITY_SCRIPT = [
  'set -eu',
  'PATH=/usr/bin:/bin; export PATH',
  'printf "%s\\n%s\\n" "$(id -u)" "$(id -un)"'
].join('\n')

export type CnbWslIdentityExecution = {
  location: CnbWslExecutionLocation & { expectedUid: string }
  identity: CnbAccountIdentity
}

/** Read the guest UID/username in the same user context that will run the CLI and Git. */
export async function readWslIdentity(
  distro: string,
  signal?: AbortSignal
): Promise<CnbWslIdentityExecution | null> {
  const result = await runWslProcess({
    distro,
    loginPath: 'none',
    program: '/bin/sh',
    args: ['-c', GUEST_IDENTITY_SCRIPT, 'orca-cnb-identity'],
    env: { WSLENV: '' },
    timeoutMs: IDENTITY_TIMEOUT_MS,
    maxOutputBytes: 4096,
    signal
  })
  if (!result.environmentResolved || result.code !== 0 || result.outputTruncated) {
    return null
  }
  const [uid, username, extra] = result.stdout.trimEnd().split('\n')
  return /^\d+$/.test(uid) && username && !/[\r\n\0]/.test(username) && extra === undefined
    ? {
        location: { kind: 'wsl', distro, expectedUid: uid },
        identity: {
          uid: `wsl:${distro}:${uid}`,
          username,
          platform: 'linux',
          location: { kind: 'wsl', distro }
        }
      }
    : null
}
