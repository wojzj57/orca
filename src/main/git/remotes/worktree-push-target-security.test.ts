import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isSafePushTargetRemoteUrl } from '../../../shared/git/remotes/git-push-target-validation'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import { materializeWorktreePushTargetRemote } from './worktree-push-target-materialization'
import { verifyGitPushTargetRemote } from './push-target-validation'
import { migrateForkRemoteRefspecsWithExec } from './worktree-push-target-refspec-migration'
import {
  findRemoteForUrl,
  prepareWorktreePushTargetWithExec,
  remoteAlreadyMatchesUrl
} from './worktree-push-target-setup'

describe.each([
  ['cnb', 'https://cnb.cool/team/nested/repo.git', 'https://cnb.cool/other/repo.git'],
  ['gongfeng', 'https://git.woa.com/team/nested/repo.git', 'https://git.woa.com/other/repo.git']
])('%s review push target', (_provider, sourceUrl, otherUrl) => {
  it('accepts only canonical provider clone URLs', () => {
    expect(isSafePushTargetRemoteUrl(sourceUrl)).toBe(true)
    expect(isSafePushTargetRemoteUrl(sourceUrl.replace('https://', 'git@').replace('/', ':'))).toBe(
      true
    )
    expect(isSafePushTargetRemoteUrl(sourceUrl.replace('.git', '/%2e%2e/repo.git'))).toBe(false)
    expect(isSafePushTargetRemoteUrl(`${sourceUrl}?redirect=other`)).toBe(false)
    expect(isSafePushTargetRemoteUrl(sourceUrl.replace('https://', 'https://evil@'))).toBe(false)
  })

  it('rejects a reused remote whose effective push URL differs from its fetch URL', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'orca-review-remote-'))
    const run = (args: string[], cwd = directory) => gitExecFileAsync(args, { cwd })
    const execGit = (args: string[], cwd: string) => run(args, cwd)
    try {
      await run(['init', '--quiet'])
      await run(['remote', 'add', 'pr-head', sourceUrl])
      expect(await remoteAlreadyMatchesUrl(execGit, directory, 'pr-head', sourceUrl)).toBe(true)
      await run(['config', `remote.pr-head.pushurl`, otherUrl])
      expect(await remoteAlreadyMatchesUrl(execGit, directory, 'pr-head', sourceUrl)).toBe(false)
      expect(await findRemoteForUrl(execGit, directory, sourceUrl)).toBeNull()
      await expect(
        verifyGitPushTargetRemote(directory, {
          remoteName: 'pr-head',
          branchName: 'feature',
          remoteUrl: sourceUrl
        })
      ).rejects.toThrow('no longer points to its source repository')

      await run(['config', '--unset', `remote.pr-head.pushurl`])
      await run(['config', '--add', `remote.pr-head.pushurl`, sourceUrl])
      await run(['config', '--add', `remote.pr-head.pushurl`, sourceUrl])
      expect(await remoteAlreadyMatchesUrl(execGit, directory, 'pr-head', sourceUrl)).toBe(false)
      await run(['config', '--unset-all', `remote.pr-head.pushurl`])
      await run(['config', `url.${pathToFileURL(directory).href}.insteadOf`, sourceUrl])
      expect(await remoteAlreadyMatchesUrl(execGit, directory, 'pr-head', sourceUrl)).toBe(true)
    } finally {
      if (path.dirname(directory) === tmpdir()) {
        rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    }
  })

  it('keeps a reused user remote fetch and tag configuration through creation and materialization', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'orca-review-reuse-'))
    const source = path.join(directory, 'source')
    const bare = path.join(directory, 'source.git')
    const run = (args: string[], cwd = directory) => gitExecFileAsync(args, { cwd })
    const execGit = (args: string[], cwd: string) => run(args, cwd)
    try {
      await run(['init', '--quiet', '--bare', bare])
      await run(['init', '--quiet', '--initial-branch=feature', source])
      await run([
        '-C',
        source,
        '-c',
        'user.name=Orca Test',
        '-c',
        'user.email=orca-test@example.invalid',
        '-c',
        'commit.gpgSign=false',
        'commit',
        '--quiet',
        '--allow-empty',
        '-m',
        'source'
      ])
      await run(['push', '--quiet', bare, 'HEAD:refs/heads/feature'], source)
      await run(['remote', 'add', 'origin', sourceUrl], source)
      await run(['config', 'remote.origin.tagOpt', '--tags'], source)
      await run(['config', `url.${pathToFileURL(bare).href}.insteadOf`, sourceUrl], source)
      const beforeFetch = (await run(['config', '--get-all', 'remote.origin.fetch'], source)).stdout
      const target = { remoteName: 'pr-head', remoteUrl: sourceUrl, branchName: 'feature' }
      const prepared = await prepareWorktreePushTargetWithExec(
        execGit,
        source,
        target,
        () => false,
        async () => false
      )
      expect(prepared.remoteName).toBe('origin')
      expect(prepared.remoteCreated).toBeUndefined()
      await materializeWorktreePushTargetRemote(source, prepared)
      expect((await run(['config', '--get-all', 'remote.origin.fetch'], source)).stdout).toBe(
        beforeFetch
      )
      expect((await run(['config', '--get', 'remote.origin.tagOpt'], source)).stdout.trim()).toBe(
        '--tags'
      )
      const userRemote = 'pr-cnb-aaaaaaaaaaaa'
      await run(['remote', 'add', userRemote, sourceUrl], source)
      const userFetch = (await run(['config', '--get-all', `remote.${userRemote}.fetch`], source))
        .stdout
      await migrateForkRemoteRefspecsWithExec(
        source,
        'repo',
        { getAllWorktreeMeta: () => ({}) },
        execGit
      )
      expect(
        (await run(['config', '--get-all', `remote.${userRemote}.fetch`], source)).stdout
      ).toBe(userFetch)

      await run(['config', '--unset-all', 'remote.origin.fetch'], source)
      await run(
        ['config', '--add', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main'],
        source
      )
      const restrictedFetch = (await run(['config', '--get-all', 'remote.origin.fetch'], source))
        .stdout
      const dedicated = await materializeWorktreePushTargetRemote(source, {
        remoteName: 'origin',
        remoteUrl: sourceUrl,
        branchName: 'feature'
      })
      expect(dedicated.remoteName).toMatch(/^pr-(?:cnb|gongfeng)-[a-f0-9]{12}$/)
      expect(dedicated.remoteCreated).toBe(true)
      expect((await run(['config', '--get-all', 'remote.origin.fetch'], source)).stdout).toBe(
        restrictedFetch
      )
      expect((await run(['config', '--get', 'remote.origin.tagOpt'], source)).stdout.trim()).toBe(
        '--tags'
      )
    } finally {
      if (path.dirname(directory) === tmpdir()) {
        rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    }
  })
})
