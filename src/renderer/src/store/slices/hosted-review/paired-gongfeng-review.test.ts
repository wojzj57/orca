import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { runtimeCompatibilityChecks } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import { GONGFENG_RUNTIME_CAPABILITY } from '../../../../../shared/gongfeng/gongfeng-contracts'
import { GONGFENG_BOUND_REVIEW_CAPABILITY } from '../../../../../shared/gongfeng/gongfeng-review-binding'
import { replaceRuntimeEnvironmentRevisions } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import {
  pairedStore,
  repoPath,
  gitHubUrl,
  gitLabUrl,
  privateGitLabUrl,
  bitbucketUrl,
  gongfengUrl,
  expected,
  identity,
  linked,
  args,
  openReview,
  found
} from './paired-gongfeng-review.test-fixture'

afterEach(() => {
  replaceRuntimeEnvironmentRevisions([])
  vi.unstubAllGlobals()
})

it('binds the form to its eligibility reader across replacement and send admission', async () => {
  const env = 'same-environment'
  let runtime = 'runtime-a'
  let replaceDuringRead = false
  const { store, calls } = pairedStore(
    env,
    gongfengUrl,
    null,
    [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
    ({ method, params }) => {
      if (method === 'hostedReview.getCreationEligibility') {
        if (replaceDuringRead) {
          replaceRuntimeEnvironmentRevisions([{ id: env, createdAt: 17, pairingRevision: 19 }])
        }
        return { provider: 'gongfeng', canCreate: true, gongfengCreateIdentity: expected }
      }
      expect(method).toBe('hostedReview.create')
      expect(params).not.toHaveProperty('gongfengFormOwner')
      return { ok: true, ...linked }
    },
    () => runtime
  )
  const api = store.getState()
  const readForm = async () => {
    const eligibility = await api.getHostedReviewCreationEligibility({
      repoId: args.repoId,
      repoPath,
      branch: args.head,
      repoOwnerExecutionHostId: `runtime:${env}`
    })
    expect(eligibility.canCreate).toBe(true)
    return {
      ...args,
      expectedGongfeng: eligibility.gongfengCreateIdentity,
      gongfengFormOwner: eligibility.gongfengFormOwner
    }
  }
  const writes = () => calls.filter(({ method }) => method === 'hostedReview.create')
  const original = await readForm()
  expect(await api.createHostedReview(repoPath, original)).toMatchObject({ ok: true })
  const rejection = { code: 'validation', error: expect.stringMatching(/refresh/i) }
  replaceRuntimeEnvironmentRevisions([{ id: env, createdAt: 17, pairingRevision: 18 }])
  expect(await api.createHostedReview(repoPath, original)).toMatchObject(rejection)
  expect(await api.createHostedReview(repoPath, args)).toMatchObject(rejection)
  const replaced = await readForm()
  expect(await api.createHostedReview(repoPath, replaced)).toMatchObject({ ok: true })
  const admitting = api.createHostedReview(repoPath, replaced)
  replaceRuntimeEnvironmentRevisions([], { retired: [env], sameHost: [] })
  replaceRuntimeEnvironmentRevisions([{ id: env, createdAt: 17, pairingRevision: 18 }])
  expect(await admitting).toMatchObject(rejection)
  expect(await api.createHostedReview(repoPath, replaced)).toMatchObject(rejection)
  const sameRevision = await readForm()
  runtime = 'runtime-b'
  runtimeCompatibilityChecks.delete(env)
  expect(await api.createHostedReview(repoPath, sameRevision)).toMatchObject(rejection)
  expect(await api.createHostedReview(repoPath, await readForm())).toMatchObject({ ok: true })
  replaceDuringRead = true
  const late = await api.getHostedReviewCreationEligibility({ repoPath, branch: args.head })
  expect(late.canCreate).toBe(false)
  expect(late.gongfengFormOwner).toBeUndefined()
  expect(
    writes().map((rpc) => [
      rpc.expectedEnvironmentRuntimeId,
      rpc.expectedEnvironmentPairingRevision
    ])
  ).toEqual([
    ['runtime-a', 17],
    ['runtime-a', 18],
    ['runtime-b', 18]
  ])
})

it.each([
  ['legacy-github', gitHubUrl, gongfengUrl, 'github', false],
  ['legacy-gitlab', gitLabUrl, gongfengUrl, 'gitlab', false],
  ['legacy-bitbucket', bitbucketUrl, gongfengUrl, 'bitbucket', false],
  ['legacy-private-gitlab', privateGitLabUrl, gongfengUrl, null, false],
  ['legacy-gongfeng', gongfengUrl, gitHubUrl, null, false],
  ['legacy-gongfeng-private-upstream', gongfengUrl, privateGitLabUrl, null, false],
  ['current-private-gitlab', privateGitLabUrl, gongfengUrl, 'gitlab', true],
  ['current-github', gitHubUrl, gongfengUrl, 'github', true],
  ['current-gongfeng', gongfengUrl, privateGitLabUrl, 'gongfeng', true]
] as const)(
  'routes mixed remotes by origin on %s',
  async (env, origin, upstream, provider, modern) => {
    const { store, calls } = pairedStore(
      env,
      origin,
      upstream,
      modern ? [GONGFENG_RUNTIME_CAPABILITY] : [],
      ({ method }) => {
        if (method === 'hostedReview.forBranch') {
          return provider === 'gongfeng'
            ? { ...linked, provider }
            : { provider: provider ?? 'github', number: 8 }
        }
        if (method === 'hostedReview.getCreationEligibility') {
          return {
            provider: provider ?? 'github',
            canCreate: true,
            gongfengCreateIdentity: expected
          }
        }
        if (method === 'hostedReview.create') {
          return { ok: true, number: 8, url: origin }
        }
        throw new Error(method)
      },
      undefined,
      true
    )
    const api = store.getState()
    const review = await api.fetchHostedReviewForBranch(repoPath, 'feature', {
      force: true,
      userRefresh: true
    })
    const eligibility = await api.getHostedReviewCreationEligibility({
      repoPath,
      branch: 'feature'
    })
    expect(review?.provider ?? null).toBe(provider)
    expect(eligibility.provider).toBe(provider ?? 'unsupported')
    expect(eligibility.canCreate).toBe(provider !== null)
    expect(calls.filter((rpc) => rpc.method.startsWith('hostedReview.'))).toHaveLength(
      provider ? 2 : 0
    )
    if (provider !== 'gongfeng') {
      const input = {
        provider: provider ?? 'gitlab',
        head: 'feature',
        base: 'main',
        title: 'Review'
      } as const
      const result = await api.createHostedReview(repoPath, input)
      if (provider) {
        expect(result.ok).toBe(true)
      } else {
        expect(eligibility.blockedReason).toBe('host_update_required')
        expect(result).toMatchObject({ ok: false, reason: 'host_update_required' })
        expect(
          await api.createStackedHostedReview(repoPath, { ...input, provider: 'github' })
        ).toMatchObject({
          ok: false,
          reason: 'host_update_required'
        })
        expect(calls.filter((rpc) => rpc.method.startsWith('hostedReview.'))).toHaveLength(0)
      }
    }
  }
)

it.each([
  [privateGitLabUrl, gongfengUrl, 'gitlab'],
  [gongfengUrl, privateGitLabUrl, 'gongfeng']
] as const)(
  'uses an owner-provided origin key for %s even without Gongfeng capability',
  async (origin, upstream, provider) => {
    const capabilities: string[] = []
    const { store, calls } = pairedStore(
      `origin-key-${provider}`,
      origin,
      upstream,
      capabilities,
      ({ method }) => {
        if (method === 'hostedReview.create') {
          return {
            ok: true,
            number: 8,
            url: 'https://gitlab.example.test/team/project/-/merge_requests/8'
          }
        }
        return { provider, number: 8, canCreate: true }
      }
    )
    const api = store.getState()
    const allowed = provider === 'gitlab'
    const review = await api.fetchHostedReviewForBranch(repoPath, 'feature', { force: true })
    expect(review?.provider ?? null).toBe(allowed ? provider : null)
    const eligibility = await api.getHostedReviewCreationEligibility({
      repoPath,
      branch: 'feature'
    })
    expect(eligibility.provider).toBe(provider)
    expect(eligibility.canCreate).toBe(allowed)
    const input = { provider: 'gitlab', base: 'main', head: 'feature', title: 'Review' } as const
    expect((await api.createHostedReview(repoPath, input)).ok).toBe(allowed)
    if (!allowed) {
      capabilities.push(GONGFENG_RUNTIME_CAPABILITY)
      expect(await api.createHostedReview(repoPath, input)).toMatchObject({
        reason: 'gongfeng_form_changed'
      })
      expect(
        await api.createStackedHostedReview(repoPath, { ...input, provider: 'github' })
      ).toMatchObject({ reason: 'gongfeng_form_changed' })
    }
    expect(calls.filter((rpc) => rpc.method === 'git.remoteCommitUrl')).toHaveLength(0)
    expect(calls.filter((rpc) => rpc.method.startsWith('hostedReview.'))).toHaveLength(
      allowed ? 3 : 0
    )
  }
)

it('resumes private GitLab review on an upgraded host with the same legacy catalog', async () => {
  const capabilities: string[] = []
  const { store, calls } = pairedStore(
    'upgraded-private-gitlab',
    privateGitLabUrl,
    gongfengUrl,
    capabilities,
    (rpc) => {
      expect(rpc.expectedEnvironmentRuntimeId).toBe('upgraded-private-gitlab')
      expect(rpc.expectedEnvironmentPairingRevision).toBe(17)
      return { provider: 'gitlab', canCreate: true }
    },
    undefined,
    true
  )
  const eligibility = () =>
    store.getState().getHostedReviewCreationEligibility({ repoPath, branch: 'feature' })
  expect(await eligibility()).toMatchObject({
    blockedReason: 'host_update_required',
    canCreate: false
  })
  capabilities.push(GONGFENG_RUNTIME_CAPABILITY)
  expect(await eligibility()).toMatchObject({ provider: 'gitlab', canCreate: true })
  expect(
    calls.filter(({ method }) => method === 'hostedReview.getCreationEligibility')
  ).toHaveLength(1)
})

it.each([
  ['gitlab', privateGitLabUrl],
  ['bitbucket', 'https://bitbucket.org/team/project.git'],
  ['azure-devops', 'https://dev.azure.com/org/team/_git/project'],
  ['gitea', 'https://forge.example/team/project.git']
])('retains the established %s origin on a legacy host', async (provider, origin) => {
  const { store, calls } = pairedStore(provider, origin, null, [], () => ({ provider, number: 22 }))
  expect(
    await store.getState().fetchHostedReviewForBranch(repoPath, 'feature', { force: true })
  ).toMatchObject({ provider })
  expect(calls.some(({ method }) => method === 'git.remoteCommitUrl')).toBe(false)
})

it('recovers a lost write receipt only from the original host and exact review identity', async () => {
  let readable = false
  let stored: typeof found | null = null
  const { store, calls, form } = pairedStore(
    'receipt',
    gongfengUrl,
    gitHubUrl,
    [GONGFENG_BOUND_REVIEW_CAPABILITY],
    (rpc) => {
      expect(rpc.expectedEnvironmentPairingRevision).toBe(17)
      expect(rpc.expectedEnvironmentRuntimeId).toBe('receipt')
      if (rpc.method === 'hostedReview.create') {
        stored = found
        throw new Error('Connection closed after host accepted creation')
      }
      expect(rpc.method).toBe('hostedReview.getCreationEligibility')
      expect(rpc.params).toMatchObject({
        repo: 'project',
        worktree: 'path:/checkout',
        branch: 'local-feature',
        base: 'main',
        currentHeadOid: expected.headSha
      })
      return readable
        ? stored
        : { ...found, review: { ...linked, gongfeng: { ...identity, projectId: 88 } } }
    }
  )
  const create = () => store.getState().createHostedReview(repoPath, form)
  const results = await Promise.all([create(), create()])
  for (const result of results) {
    expect(result).toMatchObject({ code: 'unknown_completion', reason: 'creation_unconfirmed' })
  }
  readable = true
  expect(await create()).toMatchObject({ code: 'already_exists', existingReview: linked })
  expect(calls.filter((rpc) => rpc.method === 'hostedReview.create')).toHaveLength(1)
  expect(calls.filter((rpc) => rpc.method === 'hostedReview.getCreationEligibility')).toHaveLength(
    2
  )
})

it('leaves a lost write unconfirmed when its original pairing is replaced', async () => {
  const { store, calls, form } = pairedStore(
    'replaced-receipt',
    gongfengUrl,
    gitHubUrl,
    [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
    ({ method }) => {
      if (method === 'hostedReview.create') {
        throw new Error('Lost receipt')
      }
      if (method === 'hostedReview.forBranch') {
        return { review: openReview, readOutcome: 'provider' }
      }
      replaceRuntimeEnvironmentRevisions([{ id: 'replaced-receipt', createdAt: 31 }])
      return found
    }
  )
  const create = () => store.getState().createHostedReview(repoPath, form)
  const first = await create()
  expect(first).toMatchObject({
    code: 'unknown_completion',
    reason: 'creation_unconfirmed',
    error: expect.any(String)
  })
  expect(
    await store.getState().fetchHostedReviewForBranch(repoPath, args.head, { userRefresh: true })
  ).toMatchObject(linked)
  try {
    await setRendererUiLanguage('zh')
    const translated = i18n.getResource(
      'zh',
      'translation',
      'sourceControl.gongfengReview04.creationUnconfirmed'
    )
    expect(translated).toEqual(expect.any(String))
    const retry = await create()
    expect(retry).toMatchObject({
      code: 'unknown_completion',
      reason: 'creation_unconfirmed',
      error: translated
    })
    expect(first).not.toMatchObject({ error: translated })
  } finally {
    await setRendererUiLanguage('en')
  }
  expect(calls.filter((rpc) => rpc.method === 'hostedReview.create')).toHaveLength(1)
  expect(calls.filter((rpc) => rpc.method === 'hostedReview.getCreationEligibility')).toHaveLength(
    1
  )
})

it('a fresh branch read settles a lost creation so a closed MR can be followed by a new one', async () => {
  let review: typeof openReview | null = null
  let readOutcome = 'provider'
  let writes = 0
  const { store, calls, form } = pairedStore(
    'refresh-receipt',
    gongfengUrl,
    null,
    [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
    ({ method }) => {
      if (method === 'hostedReview.create') {
        if (++writes === 1) {
          throw new Error('Lost create response')
        }
        return { ok: true, number: 9 }
      }
      if (method === 'hostedReview.forBranch') {
        return { review, readOutcome }
      }
      if (method === 'hostedReview.getCreationEligibility') {
        return { ...found, review: null }
      }
      throw new Error(method)
    }
  )
  const api = store.getState()
  const create = () => api.createHostedReview(repoPath, form)
  const refresh = (branch: string) =>
    api.fetchHostedReviewForBranch(repoPath, branch, { userRefresh: true })
  expect(await create()).toMatchObject({ code: 'unknown_completion' })
  review = openReview
  await refresh('another-local-branch')
  readOutcome = 'cached'
  await refresh(args.head)
  readOutcome = 'provider'
  review = { ...openReview, baseRefName: 'release' }
  await refresh(args.head)
  review = { ...openReview, headSha: 'b'.repeat(40) }
  await refresh(args.head)
  expect(await create()).toMatchObject({ code: 'unknown_completion' })
  expect(writes).toBe(1)
  review = openReview
  expect(await refresh(args.head)).toMatchObject(linked)
  review = null
  expect(await refresh(args.head)).toBeNull()
  expect(await create()).toMatchObject({ ok: true, number: 9 })
  expect(writes).toBe(2)
  expect(
    calls.filter(({ method }) => method === 'hostedReview.getCreationEligibility')
  ).toHaveLength(2)
})

it('settles a lost write from Source Control eligibility alone before the MR closes', async () => {
  let visible = false
  let writes = 0
  const { store, calls } = pairedStore(
    'eligibility-only',
    gongfengUrl,
    null,
    [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
    ({ method }) => {
      if (method === 'hostedReview.create') {
        if (++writes === 1) {
          throw new Error('Connection closed after create')
        }
        return { ok: true, number: 9 }
      }
      expect(method).toBe('hostedReview.getCreationEligibility')
      return {
        ...found,
        review: visible ? linked : null,
        reviewLookupOutcome: visible ? 'found' : 'not_found',
        canCreate: !visible,
        blockedReason: visible ? 'existing_review' : null,
        nextAction: visible ? 'open_existing_review' : null,
        head: expected.sourceBranch
      }
    }
  )
  const api = store.getState()
  const refresh = () =>
    api.getHostedReviewCreationEligibility({
      repoPath,
      repoId: args.repoId,
      worktreePath: repoPath,
      branch: args.head,
      repoOwnerExecutionHostId: 'runtime:eligibility-only',
      currentHeadOid: expected.headSha,
      hasUpstream: true
    })
  const create = (eligibility: Awaited<ReturnType<typeof refresh>>) =>
    api.createHostedReview(repoPath, {
      ...args,
      expectedGongfeng: eligibility.gongfengCreateIdentity,
      gongfengFormOwner: eligibility.gongfengFormOwner
    })
  const before = await refresh()
  expect(before.canCreate).toBe(true)
  expect(await create(before)).toMatchObject({ code: 'unknown_completion' })
  visible = true
  expect(await refresh()).toMatchObject({ canCreate: false, review: linked })
  visible = false
  const afterClosure = await refresh()
  expect(afterClosure.canCreate).toBe(true)
  expect(await create(afterClosure)).toMatchObject({ ok: true, number: 9 })
  expect(writes).toBe(2)
  expect(
    calls.filter(({ method }) => method === 'hostedReview.getCreationEligibility')
  ).toHaveLength(4)
})

it.each(['create response', 'branch read'])(
  'honors the original MR receipt from the %s while a replacement MR is open',
  async (source) => {
    const receipt = { globalId: 401, iid: 8 }
    const replacement = {
      ...openReview,
      number: 9,
      gongfeng: { ...identity, globalId: 502, iid: 9 },
      url: 'https://git.woa.com/team/project/merge_requests/9'
    }
    let readable = false
    const { store, calls, form } = pairedStore(
      `known-receipt-${source.replace(' ', '-')}`,
      gongfengUrl,
      null,
      [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
      ({ method, params }) => {
        if (method === 'hostedReview.create') {
          if (source === 'branch read') {
            throw new Error('Lost create response')
          }
          return { ok: false, code: 'unknown_completion', gongfengCreationReceipt: receipt }
        }
        if (method === 'hostedReview.getCreationEligibility') {
          return { ...found, review: params.hasUpstream ? replacement : null, canCreate: false }
        }
        if (method === 'hostedReview.forBranch' && params.linkedGongfengMR) {
          expect(params.linkedGongfengMR).toMatchObject({
            projectPath: expected.projectPath,
            projectId: 12,
            ...receipt
          })
          return {
            readOutcome: 'provider',
            review: readable ? { ...openReview, state: 'closed' } : replacement
          }
        }
        if (method === 'hostedReview.forBranch') {
          return {
            readOutcome: 'provider',
            review: {
              ...replacement,
              ...(source === 'branch read' && { gongfengCreationReceipt: receipt })
            }
          }
        }
        throw new Error(method)
      }
    )
    const api = store.getState()
    const create = () => api.createHostedReview(repoPath, form)
    expect(await create()).toMatchObject({ code: 'unknown_completion' })
    expect(
      await api.fetchHostedReviewForBranch(repoPath, args.head, { userRefresh: true })
    ).toMatchObject({ number: 9 })
    expect(
      await api.getHostedReviewCreationEligibility({
        repoPath,
        branch: args.head,
        hasUpstream: true
      })
    ).toMatchObject({ review: { number: 9 } })
    expect(await create()).toMatchObject({ code: 'unknown_completion' })
    readable = true
    expect(await create()).toMatchObject({ code: 'already_exists', existingReview: linked })
    expect(calls.filter(({ method }) => method === 'hostedReview.create')).toHaveLength(1)
  }
)

it.each(['branch', 'eligibility'])(
  'a late response from the %s reader cannot settle a write dispatched after the read started',
  async (reader) => {
    let release!: () => void
    const delayed = new Promise<void>((resolve) => {
      release = resolve
    })
    const { store, calls, form } = pairedStore(
      `late-${reader}-read`,
      gongfengUrl,
      null,
      [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
      async ({ method, params }) => {
        if (method === 'hostedReview.create') {
          throw new Error('Lost create response')
        }
        if (method === 'hostedReview.forBranch') {
          await delayed
          return { review: openReview, readOutcome: 'provider' }
        }
        if (method === 'hostedReview.getCreationEligibility') {
          if (params.hasUpstream) {
            await delayed
            return { ...found, canCreate: false }
          }
          return { ...found, review: null }
        }
        throw new Error(method)
      }
    )
    const api = store.getState()
    const stale =
      reader === 'branch'
        ? api.fetchHostedReviewForBranch(repoPath, args.head, { userRefresh: true })
        : api
            .getHostedReviewCreationEligibility({ repoPath, branch: args.head, hasUpstream: true })
            .then((result) => result.review)
    expect(await api.createHostedReview(repoPath, form)).toMatchObject({
      code: 'unknown_completion'
    })
    release()
    expect(await stale).toMatchObject(linked)
    expect(await api.createHostedReview(repoPath, form)).toMatchObject({
      code: 'unknown_completion'
    })
    expect(calls.filter(({ method }) => method === 'hostedReview.create')).toHaveLength(1)
  }
)

it('keeps an uncertain write locked across superseded and differently scoped eligibility results', async () => {
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let pause = true
  let visible: typeof found | null = found
  const { store, form, calls } = pairedStore(
    'eligibility-scope',
    gongfengUrl,
    null,
    [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
    async ({ method, params }) => {
      if (method === 'hostedReview.create') {
        throw new Error('Lost create response')
      }
      expect(method).toBe('hostedReview.getCreationEligibility')
      const snapshot = params.hasUpstream && visible
      if (params.hasUpstream && pause) {
        pause = false
        started.resolve()
        await resume.promise
      }
      return snapshot
        ? { ...snapshot, canCreate: false }
        : { ...found, canCreate: true, review: null, reviewLookupOutcome: 'not_found' }
    }
  )
  const api = store.getState()
  const create = () => api.createHostedReview(repoPath, form)
  const refresh = (branch = args.head, base = args.base) =>
    api.getHostedReviewCreationEligibility({ repoPath, branch, base, hasUpstream: true })
  expect(await create()).toMatchObject({ code: 'unknown_completion' })
  const slow = refresh()
  await started.promise
  visible = null
  expect((await refresh()).canCreate).toBe(true)
  resume.resolve()
  await slow
  await refresh(args.head, 'release')
  visible = found
  await refresh('different-checkout-branch')
  await refresh(args.head, 'release')
  visible = { ...found, defaultBaseRef: 'refs/heads/release' }
  await refresh()
  visible = { ...found, gongfengCreateIdentity: { ...expected, headSha: 'b'.repeat(40) } }
  await refresh()
  visible = { ...found, review: { ...linked, gongfeng: { ...identity, projectId: 99 } } }
  await refresh()
  visible = {
    ...found,
    review: { ...linked, gongfeng: { ...identity, sourceBranch: 'other-push' } }
  }
  await refresh()
  expect(await create()).toMatchObject({ code: 'unknown_completion' })
  expect(calls.filter(({ method }) => method === 'hostedReview.create')).toHaveLength(1)
})

it('rejects an unbound legacy number and a same-number response from another project', async () => {
  const { store } = pairedStore(
    'overlapping-iids',
    gongfengUrl,
    gitHubUrl,
    [GONGFENG_RUNTIME_CAPABILITY, GONGFENG_BOUND_REVIEW_CAPABILITY],
    () => ({ provider: 'gongfeng', ...linked })
  )
  const fetch = (
    linkedGongfengMR: number | { iid: number; projectPath: string; globalId: number }
  ) =>
    store
      .getState()
      .fetchHostedReviewForBranch(repoPath, 'feature', { userRefresh: true, linkedGongfengMR })
  expect(await fetch(8)).toBeNull()
  expect(await fetch({ iid: 8, projectPath: 'another/project', globalId: 930 })).toBeNull()
  expect(await fetch({ iid: 8, projectPath: expected.projectPath, globalId: 401 })).toMatchObject(
    linked
  )
})

it('admission refusal and disappearance of an explicit owner never dispatch a create locally or remotely', async () => {
  const { store, calls, form } = pairedStore(
    'unbound',
    gongfengUrl,
    gitHubUrl,
    [GONGFENG_RUNTIME_CAPABILITY],
    ({ method }) => {
      throw new Error(method)
    }
  )
  const api = store.getState()
  expect(await api.createHostedReview(repoPath, form)).toMatchObject({ code: 'validation' })
  const missing = {
    ...args,
    provider: 'github' as const,
    repoOwnerExecutionHostId: 'runtime:removed'
  }
  await expect(api.createHostedReview(repoPath, missing)).rejects.toThrow('owning host')
  await expect(api.createStackedHostedReview(repoPath, missing)).rejects.toThrow('owning host')
  expect(calls.map((rpc) => rpc.method)).toEqual(['status.get'])
})

it('retains path-only local creation for callers that omit the owner', async () => {
  const result = { ok: true, number: 22, url: 'https://github.com/team/project/pull/22' }
  const stacked = {
    ...result,
    stackNumber: 3,
    parentReview: { number: 19, url: 'https://github.com/team/project/pull/19' }
  }
  useAppStore.setState({ repos: [] })
  vi.stubGlobal('window', {
    api: {
      hostedReview: {
        create: async () => result,
        createStacked: async () => stacked
      }
    }
  })
  const input = { provider: 'github' as const, base: 'main', head: 'feature', title: 'Review' }
  expect(await useAppStore.getState().createHostedReview(repoPath, input)).toEqual(result)
  expect(await useAppStore.getState().createStackedHostedReview(repoPath, input)).toEqual(stacked)
})
