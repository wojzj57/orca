import { win32 as pathWin32 } from 'node:path'
import { buildWslExecArgs } from '../../../shared/shell/wsl/wsl-login-shell-command'
import {
  applyCnbGitCredentialEnv,
  resolveCnbGitCredentialPolicy
} from '../../cnb/execution/cnb-git-credential-policy'
import { readWslIdentity } from '../../cnb/execution/cnb-wsl-identity-read'
import { resolveWslDefaultDistro } from '../../wsl/discovery/wsl-default-distro'

export async function preparePtyCnbGitCredentialEnvironment(
  env: Record<string, string>,
  launch: { shellPath: string; shellArgs: string[] },
  signal?: AbortSignal
): Promise<void> {
  const platform = process.platform
  try {
    const isWsl =
      platform === 'win32' && pathWin32.basename(launch.shellPath).toLowerCase() === 'wsl.exe'
    if (!isWsl) {
      const policy = await resolveCnbGitCredentialPolicy({ platform })
      if (!signal?.aborted) {
        Object.assign(env, applyCnbGitCredentialEnv(env, policy, platform))
      }
      return
    }

    // Shell launch planning emits [-d distro] --exec <guest argv> for the default guest user.
    const [first, second, third] = launch.shellArgs
    const hasDistro = first === '-d' && third === '--exec'
    if (!hasDistro && first !== '--exec') {
      return
    }
    const distro = hasDistro ? second : await resolveWslDefaultDistro()
    if (typeof distro !== 'string' || !distro || signal?.aborted) {
      return
    }
    const execution = await readWslIdentity(distro, signal)
    if (!execution || signal?.aborted) {
      return
    }
    const policy = await resolveCnbGitCredentialPolicy({
      platform,
      wslDistro: distro,
      wslUid: execution.location.expectedUid
    })
    if (!policy || signal?.aborted) {
      return
    }
    Object.assign(env, applyCnbGitCredentialEnv(env, policy, platform))
    // Keep dispatch on the verified distro and user even if WSL's defaults change mid-spawn.
    launch.shellArgs = buildWslExecArgs(distro, launch.shellArgs.slice(hasDistro ? 3 : 1), {
      user: execution.identity.username
    })
  } catch {
    // An unavailable CLI or guest must not prevent a terminal from opening.
  }
}
