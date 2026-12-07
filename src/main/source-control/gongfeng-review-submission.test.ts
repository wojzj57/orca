import { expect, it, vi } from 'vitest'
import type { GongfengMr } from '../../shared/gongfeng/gongfeng-contracts'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import {
  getGongfengBranchHead,
  getGongfengMr,
  getGongfengProject,
  listGongfengMrs
} from '../gongfeng/gongfeng-client'
import { GongfengBeforeCreateError, GongfengError } from '../gongfeng/gongfeng-error'
import {
  getGongfengReviewForBranch,
  lookupGongfengReview,
  readGongfengReceipt
} from './gongfeng-review-lookup'
import { gongfengSubmissionKey, submitGongfengReview } from './gongfeng-review-submission'
import { lookupHostedReviewForCreation } from './hosted-review-creation-lookup'

vi.mock('../git/command-runner/git-exec-file', () => ({ gitExecFileAsync: vi.fn() }))
vi.mock('../gongfeng/gongfeng-client', () => ({
  getGongfengBranchHead: vi.fn(),
  getGongfengMr: vi.fn(),
  getGongfengProject: vi.fn(),
  listGongfengMrs: vi.fn()
}))

const context = { repoPath: 'fixture', executionHostId: 'local' as const }
const project = { id: 31, path: 'fixtures/project', defaultBranch: 'main' }
const readReceipt = (id: number) => readGongfengReceipt(context, project, id)

function mergeRequest(sourceBranch: string, id = 201): GongfengMr {
  return {
    kind: 'mr',
    id,
    iid: id + 1000,
    projectId: project.id,
    title: 'Fixture',
    state: 'opened',
    sourceProjectId: project.id,
    targetProjectId: project.id,
    sourceBranch,
    targetBranch: 'main',
    url: `https://git.woa.com/fixtures/project/merge_requests/${id + 1000}`
  }
}

function setupGitSource() {
  vi.mocked(getGongfengProject).mockResolvedValue(project)
  vi.mocked(gitExecFileAsync).mockImplementation(async ([command]) => {
    switch (command) {
      case 'config':
        return { stdout: 'push.default\ncurrent\0', stderr: '' }
      case 'remote':
        return { stdout: 'origin\thttps://git.woa.com/fixtures/project.git (push)', stderr: '' }
      case 'rev-parse':
        return { stdout: 'a'.repeat(40), stderr: '' }
      default:
        throw new Error('Unexpected Git operation')
    }
  })
}

function findExisting(sourceBranch: string) {
  return lookupGongfengReview(context, project, {
    projectId: project.id,
    source: { projectId: project.id, branch: sourceBranch },
    targetBranch: 'main'
  })
}

it('overlapping clicks and later reconciliation never resend an unacknowledged create', async () => {
  let writes = 0
  const operations = {
    readReceipt,
    findExisting: async () => null,
    submit: async () => {
      writes++
      throw new GongfengError('timeout')
    }
  }
  const [first, second] = await Promise.all([
    submitGongfengReview('one-project-one-branch-pair', operations),
    submitGongfengReview('one-project-one-branch-pair', operations)
  ])
  expect(first).toMatchObject({ ok: false, code: 'unknown_completion' })
  expect(second).toMatchObject({ ok: false, code: 'unknown_completion' })
  expect(await submitGongfengReview('one-project-one-branch-pair', operations)).toMatchObject({
    ok: false,
    code: 'unknown_completion'
  })
  expect(writes).toBe(1)
})

it('allows corrected fields to reach submission after a proven pre-dispatch rejection', async () => {
  let admissible = false
  let dispatched = 0
  const operations = {
    readReceipt,
    findExisting: async () => null,
    submit: async () => {
      if (!admissible) {
        throw new GongfengBeforeCreateError('invalid-input')
      }
      dispatched++
      throw new GongfengError('timeout')
    }
  }
  const [first, joined] = await Promise.all([
    submitGongfengReview('corrected-title', operations),
    submitGongfengReview('corrected-title', operations)
  ])
  expect(first).toMatchObject({
    ok: false,
    code: 'validation',
    reason: 'gongfeng_fields_invalid'
  })
  expect(joined).toEqual(first)
  admissible = true
  expect(await submitGongfengReview('corrected-title', operations)).toMatchObject({
    code: 'unknown_completion'
  })
  expect(dispatched).toBe(1)
})

it.each(['branch refresh', 'creation preflight'])(
  '%s reconciles a timeout and allows a later create after closure',
  async (read) => {
    const mr = mergeRequest(read === 'branch refresh' ? 'refresh-timeout' : 'preflight-timeout')
    const key = gongfengSubmissionKey(project.id, mr.sourceBranch, 'main')
    let visible: GongfengMr | null = null
    let writes = 0
    vi.mocked(listGongfengMrs).mockImplementation(async () => ({
      items: visible ? [visible] : [],
      hasNextPage: false
    }))
    vi.mocked(getGongfengMr).mockImplementation(async () => {
      if (!visible) {
        throw new GongfengError('not-found')
      }
      return visible
    })
    vi.mocked(getGongfengBranchHead).mockResolvedValue('a'.repeat(40))
    const operations = {
      readReceipt,
      findExisting: () => findExisting(mr.sourceBranch),
      submit: async () => {
        writes++
        if (writes === 1) {
          throw new GongfengError('timeout')
        }
        visible = mergeRequest(mr.sourceBranch, 202)
        return visible
      }
    }
    expect(await submitGongfengReview(key, operations)).toMatchObject({
      code: 'unknown_completion'
    })
    // An old closed MR can share both branches with the timed-out request.
    visible = { ...mergeRequest(mr.sourceBranch, 21), state: 'closed' }
    await lookupGongfengReview(context, project, { projectId: project.id, iid: 1021 })
    visible = null
    expect(await submitGongfengReview(key, operations)).toMatchObject({
      code: 'unknown_completion'
    })
    expect(writes).toBe(1)
    visible = mr
    setupGitSource()
    const input = { ...context, branch: mr.sourceBranch }
    const refreshed =
      read === 'branch refresh'
        ? await getGongfengReviewForBranch(input)
        : await lookupHostedReviewForCreation(input, 'gongfeng', input.branch, 'main')
    expect(refreshed.review).toMatchObject({ gongfeng: { globalId: 201 } })
    visible = null
    expect(await submitGongfengReview(key, operations)).toMatchObject({
      ok: true,
      number: 1202,
      gongfeng: { globalId: 202 }
    })
    expect(writes).toBe(2)
  }
)

it.each(['retry', 'creation preflight'])(
  '%s recovers the closed receipted MR while a different MR stays open on the same branches',
  async (read) => {
    const mr = mergeRequest(read === 'retry' ? 'closed-before-retry' : 'closed-before-preflight')
    const key = gongfengSubmissionKey(project.id, mr.sourceBranch, 'main')
    const other = mergeRequest(mr.sourceBranch, 301)
    let writes = 0
    vi.mocked(getGongfengBranchHead).mockResolvedValue('a'.repeat(40))
    const operations = {
      readReceipt,
      findExisting: () => findExisting(mr.sourceBranch),
      submit: async () => {
        writes++
        return mr
      }
    }
    vi.mocked(listGongfengMrs).mockResolvedValue({ items: [], hasNextPage: false })
    expect(await submitGongfengReview(key, operations)).toMatchObject({
      code: 'unknown_completion',
      gongfengCreationReceipt: { globalId: 201, iid: 1201 }
    })
    vi.mocked(listGongfengMrs).mockResolvedValue({ items: [other], hasNextPage: false })
    vi.mocked(getGongfengMr).mockResolvedValue(other)
    await expect(findExisting(mr.sourceBranch)).rejects.toMatchObject({ code: 'identity-mismatch' })
    const unverified = await submitGongfengReview(key, operations)
    expect(unverified).toMatchObject({ code: 'unknown_completion' })
    expect(unverified).not.toHaveProperty('gongfengCreationReceipt')
    vi.mocked(getGongfengMr).mockImplementation(async (_context, _project, globalId) =>
      globalId === mr.id ? { ...mr, state: 'merged' } : other
    )
    expect(await findExisting(mr.sourceBranch)).toMatchObject({
      number: 1301,
      gongfengCreationReceipt: { globalId: 201, iid: 1201 }
    })
    if (read === 'retry') {
      expect(await submitGongfengReview(key, operations)).toMatchObject({
        code: 'already_exists',
        existingReview: { number: 1201, gongfeng: { globalId: 201 } }
      })
    } else {
      setupGitSource()
      const found = await lookupHostedReviewForCreation(
        { ...context, branch: mr.sourceBranch },
        'gongfeng',
        mr.sourceBranch,
        'main'
      )
      expect(found.review).toMatchObject({ number: 1201, gongfeng: { globalId: 201 } })
    }
    expect(writes).toBe(1)
    expect(await submitGongfengReview(key, operations)).toMatchObject({
      code: 'already_exists',
      existingReview: { number: 1301, gongfeng: { globalId: 301 } }
    })
    expect(writes).toBe(1)
  }
)

it('refuses to create when page two shifts and finds the existing MR on a stable retry', async () => {
  const mr = mergeRequest('existing-on-page-three')
  const rows = Array.from({ length: 200 }, (_, i) => mergeRequest('other', i + 1)).concat(mr)
  let shifted = false
  vi.mocked(listGongfengMrs).mockImplementation(async (_context, _project, { page, perPage }) => {
    const items = rows.slice((page - 1) * perPage, page * perPage)
    if (page === 2 && !shifted) {
      rows.splice(120, 1)
      shifted = true
    }
    return { items, hasNextPage: items.length === perPage }
  })
  vi.mocked(getGongfengMr).mockResolvedValue(mr)
  vi.mocked(getGongfengBranchHead).mockResolvedValue('a'.repeat(40))
  let writes = 0
  const operations = {
    readReceipt,
    findExisting: () => findExisting(mr.sourceBranch),
    submit: async () => {
      writes++
      return mr
    }
  }
  const key = gongfengSubmissionKey(project.id, mr.sourceBranch, 'main')
  expect(await submitGongfengReview(key, operations)).toMatchObject({
    reason: 'review_lookup_unavailable'
  })
  expect(await submitGongfengReview(key, operations)).toMatchObject({
    code: 'already_exists',
    existingReview: { number: 1201 }
  })
  expect(writes).toBe(0)
})

it('keeps a linked merged MR readable after its source branch is deleted', async () => {
  const headSha = 'b'.repeat(40)
  const mr = { ...mergeRequest('deleted-source'), state: 'merged' as const, headSha }
  vi.mocked(listGongfengMrs).mockResolvedValue({ items: [mr], hasNextPage: false })
  vi.mocked(getGongfengMr).mockResolvedValue(mr)
  vi.mocked(getGongfengBranchHead).mockRejectedValue(new GongfengError('not-found'))

  const review = await lookupGongfengReview(context, project, {
    projectId: project.id,
    iid: mr.iid
  })

  expect(review?.headSha).toBe(headSha)
  expect(review?.gongfengHeadError).toBeUndefined()
})
