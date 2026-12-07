import { normalizeGitRemoteUrl } from '../git/remotes/git-remote-identity'

export const GONGFENG_SITE = 'https://git.woa.com'

export function isGongfengRemote(remote: string): boolean {
  return normalizeGitRemoteUrl(remote)?.startsWith('git.woa.com/') === true
}

export function isGongfengProjectPath(path: string): boolean {
  return (
    path.length <= 1024 &&
    !path.startsWith('-') &&
    path.includes('/') &&
    path
      .split('/')
      .every((part) => /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(part) && !part.endsWith('.'))
  )
}

export function parseGongfengRemote(remote: string): string | null {
  if (remote.length > 2048 || /\s/.test(remote)) {
    return null
  }
  const path = (
    /^https:\/\/(?:[\w.-]+@)?git\.woa\.com(?::443)?\/(.+)$/i.exec(remote) ??
    /^(?:git\+)?ssh:\/\/(?:[\w.-]+@)?git\.woa\.com(?::22)?\/(.+)$/i.exec(remote) ??
    /^(?:[\w.-]+@)?git\.woa\.com:(.+)$/i.exec(remote)
  )?.[1]
    ?.replace(/\/$/, '')
    .replace(/\.git$/, '')
  return path && isGongfengProjectPath(path) ? path : null
}
