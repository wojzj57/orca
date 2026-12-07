import type { WorkspaceAttachment } from '../worktree/types'
import { numberedReference } from './workspace-numbered-reference'

export function parseForgeReferenceRoute(url: URL): WorkspaceAttachment | null {
  if (url.origin === 'https://cnb.cool') {
    const match = /^(\/.+)\/-\/(pulls|issues)\/(\d+)$/.exec(url.pathname)
    if (match) {
      return numberedReference(
        url,
        'cnb',
        match[2] === 'issues' ? 'issue' : 'pr',
        `${match[1]}/-/${match[2]}`,
        match[3]
      )
    }
    throw new Error('Invalid CNB reference URL.')
  }
  if (url.origin === 'https://git.woa.com') {
    const match = /^(\/.+)\/(merge_requests|issues)\/(\d+)$/.exec(url.pathname)
    if (match) {
      return numberedReference(
        url,
        'gongfeng',
        match[2] === 'issues' ? 'issue' : 'mr',
        `${match[1]}/${match[2]}`,
        match[3]
      )
    }
    throw new Error('Invalid Gongfeng reference URL.')
  }
  return null
}
