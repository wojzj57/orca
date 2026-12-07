import { expect, it } from 'vitest'
import { cnbGitCommandEnv, needsCnbGitCredentialPolicy } from './cnb-credential-command-scope'
import { offlineGitEnv } from './git-process-env'

it('bypasses credential discovery only for local metadata or reads explicitly fenced offline', () => {
  for (const args of [
    ['config', '--list', '--show-origin', '-z'],
    ['config', '--local', '--replace-all', 'remote.origin.url', 'https://cnb.cool/team/devtool'],
    ['-C', 'a folder', 'remote', '-v'],
    ['remote', 'get-url', '--push', 'origin'],
    ['remote', 'show', '-n', 'origin'],
    ['rev-parse', '--git-path', 'index.lock'],
    ['rev-parse', '--verify', '--quiet', 'refs/heads/main'],
    ['for-each-ref', '--format=%(refname)%00%(upstream)', '--count=1', 'refs/heads/main'],
    ['symbolic-ref', '--quiet', '--short', 'HEAD'],
    ['worktree', 'list', '--porcelain', '-z']
  ]) {
    expect(needsCnbGitCredentialPolicy(args, {}), args.join(' ')).toBe(false)
  }

  for (const args of [
    ['clone', 'https://cnb.cool/team/devtool'],
    ['fetch', 'origin'],
    ['pull', '--ff-only'],
    ['push', 'origin', 'main'],
    ['remote', 'add', '-f', 'origin', 'https://cnb.cool/team/devtool'],
    ['remote', 'show', 'origin'],
    ['remote', 'show', 'origin', '--', '-n'],
    ['config', '--blo=HEAD:file', '--list'],
    ['for-each-ref'],
    ['for-each-ref', '--format=%(upstream:track)'],
    ['for-each-ref', '--', '--format=%(refname)'],
    ['rev-parse', 'HEAD^{tree}'],
    ['status', '--porcelain=v2'],
    ['cat-file', 'blob', 'HEAD:path'],
    ['--paginate', 'config', '--list'],
    ['unknown-alias']
  ]) {
    expect(needsCnbGitCredentialPolicy(args, {}), args.join(' ')).toBe(true)
  }

  const offline = offlineGitEnv({}, 'linux')
  expect(needsCnbGitCredentialPolicy(['status', '--porcelain=v2'], offline)).toBe(false)
  expect(needsCnbGitCredentialPolicy(['cat-file', 'blob', 'HEAD:path'], offline)).toBe(false)
  expect(needsCnbGitCredentialPolicy(['cat-file', '-t', 'HEAD'], { GIT_NO_LAZY_FETCH: '1' })).toBe(
    true
  )
  expect(needsCnbGitCredentialPolicy(['fetch', 'origin'], offline)).toBe(true)
  expect(needsCnbGitCredentialPolicy(['unknown-alias'], offline)).toBe(true)
})

it('keeps the same environment synchronously for local guest reads', () => {
  const env = offlineGitEnv({ HOME: '/home/test' }, 'win32')
  expect(cnbGitCommandEnv(['status', '--porcelain=v2'], env, 'Ubuntu')).toBe(env)
  expect(cnbGitCommandEnv(['worktree', 'list', '--porcelain'], env, 'Ubuntu')).toBe(env)
})
