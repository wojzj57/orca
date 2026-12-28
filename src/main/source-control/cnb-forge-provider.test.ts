import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { cnbForgeProvider, selectCnbBranchPull } from './cnb-forge-provider'
import type { ForgeReviewForBranchInput } from './forge-review-inputs'
import type { CnbPullSummary } from '../../shared/cnb/contracts/cnb-platform-reads'
import type { CnbCliLocation } from '../../shared/cnb/contracts/cnb-cli-contract'
import type { CnbPlatformReadParams } from '../cnb/execution/cnb-platform-read-data'

const platform = vi.hoisted(() => ({ read: vi.fn(), findIndexedHead: vi.fn() }))

vi.mock('../cnb/execution/cnb-platform-commands', () => ({ runCnbPlatformRead: platform.read }))
vi.mock('./cnb-pull-head-index', () => ({ lookupLocalCnbPullHeadRef: platform.findIndexedHead }))

it('resolves only the canonical CNB remote from real Git repositories', async () => {
  const fixtures = [
    {
      name: 'upstream-only',
      remotes: [['upstream', 'https://cnb.cool/team/repo.git']]
    },
    {
      name: 'upstream-cnb-origin-github',
      remotes: [
        ['upstream', 'https://cnb.cool/team/subgroup/repo.git'],
        ['origin', 'https://github.com/fork/repo.git']
      ]
    },
    {
      name: 'upstream-and-fork',
      remotes: [
        ['upstream', 'https://github.com/team/repo.git'],
        ['origin', 'https://cnb.cool/fork/repo.git']
      ]
    },
    {
      name: 'named-remote-only',
      remotes: [['review', 'https://cnb.cool/another-team/another-repo.git']]
    }
  ]
  const root = await mkdtemp(join(tmpdir(), 'orca-cnb-forge-'))
  try {
    const outcomes = await Promise.all(
      fixtures.map(async ({ name, remotes }) => {
        const repoPath = join(root, name)
        await gitExecFileAsync(['init', '--quiet', repoPath], { cwd: root })
        for (const [remote, url] of remotes) {
          await gitExecFileAsync(['remote', 'add', remote, url], { cwd: repoPath })
        }
        return cnbForgeProvider.resolveRepository({
          repoPath,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        })
      })
    )
    expect(outcomes).toEqual([
      { host: 'cnb.cool', path: 'team/repo' },
      { host: 'cnb.cool', path: 'team/subgroup/repo' },
      null,
      { host: 'cnb.cool', path: 'another-team/another-repo' }
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('uses the source fork when HEAD is ahead and refuses an ambiguous fork or PR head', () => {
  const sourceRepository = { host: 'cnb.cool', path: 'alice/project' } as const
  const expected: CnbPullSummary = {
    number: '12',
    title: 'Alice’s PR',
    url: 'https://cnb.cool/team/project/-/pulls/12',
    state: 'open',
    sourceBranch: 'fix/api',
    sourceRepository,
    headSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  }
  const anotherFork: CnbPullSummary = {
    ...expected,
    number: '13',
    sourceRepository: { host: 'cnb.cool', path: 'bob/project' }
  }
  const ahead = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  expect(selectCnbBranchPull([anotherFork, expected], sourceRepository, ahead)?.number).toBe('12')
  expect(selectCnbBranchPull([anotherFork, expected], null, expected.headSha)).toBeNull()
  expect(selectCnbBranchPull([anotherFork], sourceRepository, expected.headSha)).toBeNull()
  const anotherActive = { ...expected, number: '14', headSha: ahead }
  expect(
    selectCnbBranchPull([anotherActive, expected], sourceRepository, expected.headSha)?.number
  ).toBe('12')
  expect(selectCnbBranchPull([anotherActive, expected], sourceRepository)).toBeNull()
})

it('reads linked CNB PRs in the project distro when Git runs on Windows', async () => {
  const repoPath = await mkdtemp(join(tmpdir(), 'orca-cnb-hybrid-'))
  try {
    await gitExecFileAsync(['init', '--quiet'], { cwd: repoPath })
    await gitExecFileAsync(['remote', 'add', 'origin', 'https://cnb.cool/team/repo.git'], {
      cwd: repoPath
    })
    platform.read.mockImplementationOnce(async ({ location }: { location: CnbCliLocation }) =>
      location.kind === 'wsl' && location.distro === 'Ubuntu'
        ? { ok: true, value: { number: '12', title: 'Review in Ubuntu', state: 'open' } }
        : { ok: false, code: 'cnb_login_required' }
    )
    await expect(
      cnbForgeProvider.getReviewForBranch({
        repoPath,
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        branch: 'unrelated',
        linkedReviewNumber: 12,
        localGitExecOptions: {},
        cnbPlatformScope: { location: { kind: 'wsl', distro: 'Ubuntu' } }
      })
    ).resolves.toMatchObject({
      provider: 'cnb',
      number: 12,
      url: 'https://cnb.cool/team/repo/-/pulls/12'
    })
  } finally {
    await rm(repoPath, { recursive: true, force: true })
  }
})

it('distinguishes branch absence from an unavailable Git checkout', async () => {
  const repoPath = await mkdtemp(join(tmpdir(), 'orca-cnb-unavailable-'))
  try {
    await gitExecFileAsync(['init', '--quiet'], { cwd: repoPath })
    const input: ForgeReviewForBranchInput = {
      repoPath,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      branch: 'feature'
    }
    await expect(cnbForgeProvider.getReviewForBranch(input)).resolves.toBeNull()
    await expect(
      cnbForgeProvider.getReviewForBranch({ ...input, repoPath: join(repoPath, 'unavailable') })
    ).rejects.toMatchObject({ code: 'cnb_target_unavailable' })
  } finally {
    await rm(repoPath, { recursive: true, force: true })
  }
})

it.each([
  {
    sourcePath: 'team/repo',
    branch: 'feature',
    head: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    expected: 91
  },
  {
    sourcePath: 'other-fork/repo',
    branch: 'feature',
    head: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    expected: 92
  },
  {
    sourcePath: 'team/repo',
    branch: 'other',
    head: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    expected: 92
  },
  {
    sourcePath: 'team/repo',
    branch: 'feature',
    head: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    expected: 92
  }
])(
  'requires canonical indexed PR source, branch and head before using #$expected',
  async ({ sourcePath, branch, head, expected }) => {
    const repoPath = await mkdtemp(join(tmpdir(), 'orca-cnb-indexed-pull-'))
    const expectedHead = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const canonicalSource = { host: 'cnb.cool', path: 'team/repo' }
    try {
      await gitExecFileAsync(['init', '--quiet'], { cwd: repoPath })
      await gitExecFileAsync(['remote', 'add', 'origin', 'https://cnb.cool/team/repo.git'], {
        cwd: repoPath
      })
      platform.findIndexedHead.mockResolvedValueOnce('91')
      platform.read.mockImplementation(async ({ params }: { params: CnbPlatformReadParams }) => {
        const pull = {
          title: 'Review',
          state: 'open',
          sourceBranch: 'feature',
          sourceRepository: canonicalSource,
          headSha: expectedHead
        }
        if (params.operation === 'get-pull' && params.number === '91') {
          return {
            ok: true,
            value: {
              ...pull,
              number: '91',
              sourceRepository: { ...canonicalSource, path: sourcePath },
              sourceBranch: branch,
              headSha: head
            }
          }
        }
        if (params.operation === 'list-pulls' && params.page === 1) {
          return { ok: true, value: { items: [], hasMore: true } }
        }
        return { ok: true, value: { items: [{ ...pull, number: '92' }], hasMore: false } }
      })
      await expect(
        cnbForgeProvider.getReviewForBranch({
          repoPath,
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          branch: 'feature',
          currentHeadOid: expectedHead
        })
      ).resolves.toMatchObject({ number: expected, headSha: expectedHead })
    } finally {
      platform.read.mockReset()
      await rm(repoPath, { recursive: true, force: true })
    }
  }
)
