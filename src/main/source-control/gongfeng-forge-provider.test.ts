import { gongfengReviewLink } from '../../shared/gongfeng/gongfeng-review-binding'
import type { CreateHostedReviewInput } from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { HostedReviewCreate } from '../../shared/rpc-contract/source-control/hosted-review-params'
import { WorktreeSet } from '../../shared/rpc-contract/workspaces/worktree-params'
import { normalizeWorkspaceAttachmentUpdate } from '../../shared/workspace-attachments/workspace-attachments'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type * as GongfengExecution from '../gongfeng/gongfeng-execution'
import { GongfengError } from '../gongfeng/gongfeng-error'
import { createHostedReview, getHostedReviewCreationEligibility } from './hosted-review-creation'
import { readHostedReviewForBranch } from './hosted-review'

const checkout = mkdtempSync(join(tmpdir(), 'orca-gongfeng-forge-'))
let head: string
let denied: 'signed-out' | 'forbidden' | null = null
let canReadSource = true
const row = {
  state: 'opened',
  id: 902,
  iid: 6,
  title: '测试 MR',
  source_project_id: 101,
  target_project_id: 101,
  source_branch: 'published',
  target_branch: 'main'
}
const second = {
  ...row,
  id: 1902,
  source_project_id: 202,
  target_project_id: 202,
  title: 'Other project'
}
let secondReviews: (typeof row)[] = []
let reviews: (typeof row)[] = []
let mayWrite = false
const writes: string[][] = []
vi.mock('../gongfeng/gongfeng-execution', async (importOriginal) => ({
  ...(await importOriginal<typeof GongfengExecution>()),
  openGongfengCli: async () => ({
    json: async (project: string | number, argv: string[]) => {
      if (denied) {
        throw new GongfengError(denied)
      }
      switch (argv.slice(0, 2).join(' ')) {
        case 'project show':
          if (project === 'fixtures/other') {
            return { id: 202, path_with_namespace: 'fixtures/other', default_branch: 'main' }
          }
          if (project !== 'fixtures/repository') {
            throw new GongfengError('not-found')
          }
          return { id: 101, path_with_namespace: 'fixtures/repository', default_branch: 'main' }
        case 'branch show':
          if (
            !canReadSource ||
            ![101, 202].includes(Number(project)) ||
            !['published', 'other-head', 'main'].includes(argv[2])
          ) {
            throw new GongfengError('forbidden')
          }
          return { name: argv[2], commit: { id: head } }
        case 'mr list':
          return project === 202 ? secondReviews : reviews
        case 'mr show':
          if (project === 202 && argv[2] === '1902') {
            return second
          }
          if (argv[2] !== '902' || project !== 101) {
            throw new GongfengError('not-found')
          }
          return row
        case 'mr create':
          if (!mayWrite) {
            throw new GongfengError('forbidden')
          }
          writes.push(argv)
          reviews = [row]
          return row
        default:
          throw new Error('Unexpected CLI operation')
      }
    }
  })
}))

const git = (...args: string[]): string =>
  execFileSync('git', args, {
    cwd: checkout,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
beforeAll(() => {
  git('init', '-b', 'local-topic')
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    '-c',
    'core.hooksPath=fixture-no-hooks',
    'commit',
    '--allow-empty',
    '-m',
    'Fixture'
  )
  head = git('rev-parse', 'HEAD')
  git('remote', 'add', 'origin', 'https://git.woa.com/fixtures/repository.git')
  git('config', 'branch.local-topic.remote', 'origin')
  git('config', 'branch.local-topic.merge', 'refs/heads/published')
  git('config', 'remote.origin.push', 'refs/heads/local-topic:refs/heads/published')
  git('update-ref', 'refs/remotes/origin/main', head)
  git('update-ref', 'refs/remotes/origin/published', head)
})
afterAll(() => rmSync(checkout, { recursive: true, force: true }))

it('revalidates permission and the mapped push branch at creation, then resolves the local IID without its source head', async () => {
  const context = {
    repoPath: checkout,
    branch: 'local-topic',
    executionHostId: 'local' as const,
    base: 'origin/main',
    hasUpstream: true
  }
  const fields: CreateHostedReviewInput = {
    provider: 'gongfeng' as const,
    base: 'origin/main',
    head: 'local-topic',
    title: '测试 MR',
    body: '第一行\n第二行'
  }
  denied = 'signed-out'
  expect(await getHostedReviewCreationEligibility(context)).toMatchObject({
    provider: 'gongfeng',
    canCreate: false,
    blockedReason: 'auth_required'
  })
  denied = 'forbidden'
  expect(await createHostedReview(checkout, fields, 'local')).toMatchObject({
    ok: false,
    code: 'forbidden'
  })
  denied = null
  const shown = await getHostedReviewCreationEligibility(context)
  fields.expectedGongfeng = HostedReviewCreate.parse({
    ...fields,
    repo: 'registered',
    expectedGongfeng: shown.gongfengCreateIdentity
  }).expectedGongfeng
  expect(shown).toMatchObject({
    provider: 'gongfeng',
    canCreate: true,
    gongfengProjectPath: 'fixtures/repository',
    head: 'published'
  })
  mayWrite = true
  expect(
    await createHostedReview(checkout, { ...fields, expectedGongfeng: undefined }, 'local')
  ).toMatchObject({
    ok: false,
    reason: 'gongfeng_form_changed'
  })
  git('remote', 'set-url', 'origin', 'https://git.woa.com/fixtures/other.git')
  expect(await getHostedReviewCreationEligibility(context)).toMatchObject({
    canCreate: true,
    gongfengCreateIdentity: { projectId: 202 }
  })
  expect(await createHostedReview(checkout, fields, 'local')).toMatchObject({
    ok: false,
    reason: 'gongfeng_form_changed'
  })
  git('remote', 'set-url', 'origin', 'https://git.woa.com/fixtures/repository.git')
  git('config', 'remote.origin.push', 'refs/heads/local-topic:refs/heads/other-head')
  expect(await getHostedReviewCreationEligibility(context)).toMatchObject({
    canCreate: true,
    head: 'other-head'
  })
  expect(await createHostedReview(checkout, fields, 'local')).toMatchObject({
    ok: false,
    reason: 'gongfeng_form_changed'
  })
  expect(writes).toHaveLength(0)
  git('config', 'remote.origin.push', 'refs/heads/local-topic:refs/heads/published')
  mayWrite = false
  expect(await createHostedReview(checkout, { ...fields, draft: true }, 'local')).toMatchObject({
    ok: false,
    code: 'validation'
  })
  expect(
    await createHostedReview(checkout, { ...fields, title: 'x'.repeat(513) }, 'local')
  ).toMatchObject({ ok: false, reason: 'gongfeng_fields_invalid' })
  expect(await createHostedReview(checkout, fields, 'local')).toMatchObject({
    ok: false,
    code: 'forbidden'
  })
  mayWrite = true
  const created = await createHostedReview(checkout, fields, 'local')
  if (!created.ok) {
    throw new Error(created.error)
  }
  expect(created).toMatchObject({ number: 6, gongfeng: { projectId: 101, globalId: 902 } })
  const stored = normalizeWorkspaceAttachmentUpdate(undefined, {
    linkedGongfengMR: gongfengReviewLink(created.url, created.gongfeng)
  })
  const reopened = WorktreeSet.parse(
    JSON.parse(JSON.stringify({ worktree: 'test-workspace', ...stored }))
  )
  expect(reopened.linkedGongfengMR).toEqual({
    iid: 6,
    projectId: 101,
    projectPath: 'fixtures/repository',
    globalId: 902
  })
  expect(
    normalizeWorkspaceAttachmentUpdate(stored, { linkedItems: reopened.linkedItems })
      .linkedGongfengMR
  ).toEqual(reopened.linkedGongfengMR)
  expect(await createHostedReview(checkout, fields, 'local')).toMatchObject({
    ok: false,
    code: 'already_exists',
    existingReview: { number: 6 }
  })
  expect(writes).toEqual([
    [
      'mr',
      'create',
      '--source-branch',
      'published',
      '--target-branch',
      'main',
      '--title',
      '测试 MR',
      '--description',
      '第一行\n第二行'
    ]
  ])
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.test',
      '-c',
      'core.hooksPath=fixture-no-hooks',
      'commit',
      '--allow-empty',
      '-m',
      'Unpushed'
    ],
    { cwd: checkout, stdio: 'pipe' }
  )
  const checkoutHead = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: checkout,
    encoding: 'utf8'
  }).trim()
  expect(checkoutHead).not.toBe(head)
  const ahead = await readHostedReviewForBranch({ ...context, currentHeadOid: checkoutHead })
  expect(ahead.review).toMatchObject({ number: 6, headSha: head })
  const saved = reviews
  reviews = []
  expect(
    await getHostedReviewCreationEligibility({ ...context, currentHeadOid: checkoutHead })
  ).toMatchObject({ canCreate: false, blockedReason: 'needs_push' })
  reviews = saved
  canReadSource = false
  const linked = await readHostedReviewForBranch({
    ...context,
    linkedGongfengMR: reopened.linkedGongfengMR
  })
  expect(linked.review).toMatchObject({
    number: 6,
    gongfeng: { globalId: 902 },
    gongfengHeadError: 'forbidden',
    url: 'https://git.woa.com/fixtures/repository/merge_requests/6'
  })
  expect(linked.review?.headSha).toBeUndefined()
  expect(
    await readHostedReviewForBranch({
      ...context,
      linkedGongfengMR: {
        iid: 6,
        projectPath: 'fixtures/repository',
        projectId: 101,
        globalId: 1902
      }
    })
  ).toMatchObject({ review: null, gongfengError: 'identity-mismatch' })
  const implicit = await readHostedReviewForBranch(context)
  expect(implicit).toMatchObject({ review: null, gongfengError: 'forbidden' })
  canReadSource = true
  secondReviews = [second]
  git('remote', 'set-url', 'origin', 'https://git.woa.com/fixtures/other.git')
  expect((await readHostedReviewForBranch(context)).review).toMatchObject({
    number: 6,
    title: 'Other project',
    gongfeng: { globalId: 1902 }
  })
  for (const link of [reopened.linkedGongfengMR, 6]) {
    expect(await readHostedReviewForBranch({ ...context, linkedGongfengMR: link })).toMatchObject({
      review: null,
      gongfengError: 'identity-mismatch'
    })
  }
  expect(writes).toHaveLength(1)
})
