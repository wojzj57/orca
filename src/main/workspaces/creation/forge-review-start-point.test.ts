import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Repo } from '../../../shared/repository/repo-types'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { gitPush } from '../../git/remotes/remote'
import { prepareWorktreePushTargetWithExec } from '../../git/remotes/worktree-push-target-setup'
import { forgeReviewSourceUrl, resolveForgeReviewStartPoint } from './forge-review-start-point'

describe('forge review source URL boundary', () => {
  it('accepts only provider-owned repositories and canonicalizes the fetch URL', () => {
    expect(forgeReviewSourceUrl('cnb', 'https://cnb.cool/team/project.git')).toBe(
      'https://cnb.cool/team/project.git'
    )
    expect(forgeReviewSourceUrl('gongfeng', 'https://git.woa.com/team/project.git')).toBe(
      'https://git.woa.com/team/project.git'
    )
    expect(forgeReviewSourceUrl('cnb', 'https://git.woa.com/team/project.git')).toBeNull()
    expect(forgeReviewSourceUrl('gongfeng', 'https://cnb.cool/team/project.git')).toBeNull()
  })

  it('rejects redirects through URL authority, query and encoded path segments', () => {
    expect(
      forgeReviewSourceUrl('cnb', 'https://cnb.cool@attacker.example/team/project.git')
    ).toBeNull()
    expect(
      forgeReviewSourceUrl('cnb', 'https://cnb.cool/team/project.git?redirect=evil')
    ).toBeNull()
    expect(forgeReviewSourceUrl('cnb', 'https://cnb.cool/team/%2e%2e/secret.git')).toBeNull()
    expect(forgeReviewSourceUrl('gongfeng', 'https://git.woa.com/team/%2fsecret.git')).toBeNull()
    expect(forgeReviewSourceUrl('gongfeng', 'file:///tmp/repo.git')).toBeNull()
  })

  it('fetches the selected branch and rejects a stale review head before worktree creation', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'orca-forge-review-'))
    const source = path.join(directory, 'source')
    const bare = path.join(directory, 'bare.git')
    const git = (cwd: string, args: string[]) => gitExecFileAsync(args, { cwd })
    const remoteUrl = 'https://git.woa.com/team/project.git'
    try {
      await git(directory, ['init', '--quiet', '--bare', bare])
      await git(directory, ['init', '--quiet', '--initial-branch=main', source])
      await git(source, ['checkout', '--quiet', '-b', 'feature'])
      await git(source, [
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
        'fixture'
      ])
      const headSha = (await git(source, ['rev-parse', 'HEAD'])).stdout.trim()
      await git(source, ['push', '--quiet', bare, 'HEAD:refs/heads/feature'])
      await git(source, ['remote', 'add', 'origin', remoteUrl])
      await git(source, [
        'config',
        '--local',
        `url.${pathToFileURL(bare).href}.insteadOf`,
        remoteUrl
      ])
      const repo = {
        id: 'fixture',
        path: source,
        displayName: 'fixture',
        badgeColor: '#888',
        addedAt: 1,
        gitRemoteIdentity: {
          canonicalKey: 'git.woa.com/team/project',
          remoteName: 'origin',
          remoteUrl
        }
      } satisfies Repo
      const args = {
        provider: 'gongfeng' as const,
        reviewNumber: '7',
        sourceBranch: 'feature',
        sourceCloneUrl: remoteUrl,
        sourceSha: headSha
      }
      const valid = await resolveForgeReviewStartPoint(repo, args, { cwd: source })
      expect(valid).toMatchObject({ baseBranch: headSha, headSha, branchNameOverride: 'feature' })
      const stale = await resolveForgeReviewStartPoint(
        repo,
        { ...args, sourceSha: '0'.repeat(40) },
        { cwd: source }
      )
      expect(stale).toEqual({
        error: 'The review source branch has changed. Refresh the task and retry.'
      })
    } finally {
      if (path.dirname(directory) === tmpdir()) {
        rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    }
  })

  it.each([
    ['cnb', 'cnb.cool'],
    ['gongfeng', 'git.woa.com']
  ] as const)(
    'publishes a %s review workspace to the fork, even with origin set to upstream',
    async (provider, host) => {
      const directory = mkdtempSync(path.join(tmpdir(), 'orca-forge-fork-'))
      const source = path.join(directory, 'source')
      const upstream = path.join(directory, 'upstream.git')
      const fork = path.join(directory, 'fork.git')
      const upstreamUrl = `https://${host}/team/project.git`
      const forkUrl = `https://${host}/contributor/project.git`
      const git = (args: string[], cwd = source) => gitExecFileAsync(args, { cwd })
      const commit = () =>
        git([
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
          'fixture'
        ])
      try {
        await git(['init', '--quiet', '--bare', upstream], directory)
        await git(['init', '--quiet', '--bare', fork], directory)
        await git(['init', '--quiet', '--initial-branch=review-workspace', source], directory)
        await git(['remote', 'add', 'origin', upstreamUrl])
        for (const [checkout, url] of [
          [upstream, upstreamUrl],
          [fork, forkUrl]
        ]) {
          await git(['config', '--local', `url.${pathToFileURL(checkout).href}.insteadOf`, url])
        }
        await git(['remote', 'add', 'wrong-publish-destination', forkUrl])
        await git(['remote', 'set-url', '--push', 'wrong-publish-destination', upstreamUrl])
        await commit()
        const headSha = (await git(['rev-parse', 'HEAD'])).stdout.trim()
        await git(['push', fork, 'HEAD:refs/heads/feature'])
        const repo = {
          id: 'fixture',
          path: source,
          displayName: 'fixture',
          badgeColor: '#888',
          addedAt: 1,
          gitRemoteIdentity: {
            canonicalKey: `${host}/team/project`,
            remoteName: 'origin',
            remoteUrl: upstreamUrl
          }
        } satisfies Repo
        const start = await resolveForgeReviewStartPoint(
          repo,
          {
            provider,
            reviewNumber: '7',
            sourceBranch: 'feature',
            sourceCloneUrl: forkUrl,
            sourceSha: headSha
          },
          { cwd: source }
        )
        if ('error' in start) {
          throw new Error(start.error)
        }
        await commit()
        const update = (await git(['rev-parse', 'HEAD'])).stdout.trim()
        const pushTarget = start.pushTarget
          ? await prepareWorktreePushTargetWithExec(
              git,
              source,
              start.pushTarget,
              () => false,
              async () => false
            )
          : undefined
        await gitPush(source, true, pushTarget)
        expect((await git(['for-each-ref', 'refs/heads'], upstream)).stdout).toBe('')
        expect((await git(['rev-parse', 'refs/heads/feature'], fork)).stdout.trim()).toBe(update)
        if (!pushTarget) {
          throw new Error('Missing review push target')
        }
        await git(['remote', 'set-url', '--push', pushTarget.remoteName, upstreamUrl])
        await expect(gitPush(source, true, pushTarget)).rejects.toThrow()
        expect((await git(['for-each-ref', 'refs/heads'], upstream)).stdout).toBe('')
      } finally {
        rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    }
  )
})
