// Run from the worktree root. Transpile current source in memory; IPC and RPC are recorders.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { compileFunction } = require('node:vm')
const ts = require('typescript-api')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const receiptPersistence = require('./receipt-persistence.cjs')
const renderer = path.resolve('src/renderer/src')
const sidebar = path.join(renderer, 'components/right-sidebar')
const noop = () => {}
const interpolate = (key, fallback, values = {}) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name])
let state, trace, send
let runtimeStatuses, folderScope
const store = { getState: () => state }
const defaults = { openAfterCreate: true, useTemplate: false }
const boundaries = {
  '@/store': { useAppStore: store },
  '@/store/index': { useAppStore: store },
  '@/store/slices/runtime-status/views/runtime-status-owner': {
    readRuntimeStatuses: () => runtimeStatuses
  },
  '@/i18n/i18n': { translate: interpolate },
  '@/i18n/use-translate': { useTranslate: () => interpolate },
  sonner: {
    toast: {
      success: (...args) => trace.toasts.push(args),
      error: (message) => trace.errors.push(message),
      warning: noop
    }
  },
  '@/lib/browser/navigation/app-http-link-open': {
    openAppHttpLink: (...args) => trace.opens.push(args)
  },
  '@/lib/browser/documents/file-preview': {},
  '@/runtime/rpc/calls/runtime-rpc-call': { callRuntimeRpc: (...args) => send(...args) },
  '@/runtime/rpc/compatibility/runtime-capability-proof': {
    runtimeEnvironmentCapabilityProof: async () => ({
      supported: true,
      runtimeId: state.runtimeEnvironments[0].runtimeId,
      pairingRevision: state.runtimeEnvironments[0].pairingRevision
    })
  },
  '../panel/worktree-scope': {
    useSourceControlScope: () => folderScope,
    sourceControlScopeRuntimeEnvironmentId: (scope) => scope?.runtimeOwnerEnvironmentId
  },
  '../panel/worktree-operation-store': {
    setCreatePrIntentNotice: (_, notice) => trace.errors.push(notice)
  },
  '../../hosted-review/creation/use-generate-before-create-pull-request': {
    useGenerateBeforeCreatePullRequest: ({ createPullRequest }) => ({
      handleCreatePullRequest: createPullRequest
    })
  },
  '../../../../../../shared/source-control/ai/source-control-ai-operation-policy': {
    resolveSourceControlAiPrCreationDefaults: () => defaults
  },
  '@/store/slices/hosted-review/generation/pull-request-generation': {},
  '@/components/ui/button': {
    Button: ({ children }) => React.createElement('button', {}, children)
  },
  '@/components/ui/dropdown-menu': {},
  '@/components/ui/tooltip': {},
  '@/components/rail-page/RailPage': { RailPageScroll: ({ children }) => children },
  '@/components/integrations/source-control/gongfeng-integration-status': {},
  '@/components/source-control/HostedReviewUnlinkMenuItem': {},
  '../../../terminal-pane/links/terminal-link-open-hints': {},
  '../task-page-localized-options': { getGitLabMRFilters: () => [] },
  './check-presentation': { prStateColor: () => '' },
  '../../checks-panel/presentation/check-presentation': {}
}
const modules = new Map()
function load(base) {
  const file = [base, `${base}.ts`, `${base}.tsx`].find(
    (f) => fs.existsSync(f) && fs.statSync(f).isFile()
  )
  assert.ok(file, `source file ${base}`)
  if (file.endsWith('.json')) {
    return require(file)
  }
  if (modules.has(file)) {
    return modules.get(file)
  }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true
    }
  }).outputText
  const module = { exports: {} }
  modules.set(file, module.exports)
  const resolve = (name) => {
    if (Object.hasOwn(boundaries, name)) {
      return boundaries[name]
    }
    if (name.startsWith('@/')) {
      return load(path.join(renderer, name.slice(2)))
    }
    if (name.startsWith('.')) {
      return load(path.resolve(path.dirname(file), name))
    }
    return require(name)
  }
  const executeModule = compileFunction(source, ['module', 'exports', 'require'], {
    filename: file
  })
  executeModule(module, module.exports, resolve)
  return module.exports
}
const { createHostedReviewCreation } = load(
  path.join(renderer, 'store/slices/hosted-review/hosted-review-creation')
)
const { createPairedGongfengReview } = load(
  path.join(renderer, 'store/slices/hosted-review/paired-gongfeng-review-creation')
)
const { replaceRuntimeEnvironmentRevisions } = load(
  path.join(renderer, 'runtime/rpc/environment-revisions/runtime-environment-revision')
)
const { useChecksPanelCreateReview } = load(
  path.join(sidebar, 'checks-panel/review-actions/use-checks-panel-create-review')
)
const { useSourceControlHostedReviewCreation } = load(
  path.join(sidebar, 'source-control/review/use-hosted-review-creation')
)
const { useSourceControlHostedReviewCreated } = load(
  path.join(sidebar, 'source-control/review/use-hosted-review-created')
)
const pairedOwner = 'runtime:paired'
const pairedRepo = {
  id: 'repo',
  path: '/same/path',
  executionHostId: pairedOwner,
  gitRemoteIdentity: { remoteName: 'origin', remoteUrl: 'https://git.woa.com/test/repo.git' }
}
const localRepo = { ...pairedRepo, executionHostId: 'local' }
const originalRow = {
  id: 'repo::/tree',
  repoId: 'repo',
  path: '/tree',
  instanceId: 'one',
  hostId: pairedOwner,
  branch: 'refs/heads/topic'
}
const identity = {
  projectId: 12,
  projectPath: 'test/repo',
  sourceProjectId: 13,
  sourceBranch: 'published',
  headSha: 'a'.repeat(40)
}
const review = {
  provider: 'gongfeng',
  number: 7,
  state: 'open',
  url: 'https://git.woa.com/test/repo/merge_requests/7',
  gongfeng: { projectId: 12, sourceProjectId: 13, sourceBranch: 'published', iid: 7, globalId: 207 }
}
const eligibility = {
  provider: 'gongfeng',
  canCreate: true,
  head: 'published',
  gongfengCreateIdentity: identity
}
const ref = (current) => ({ current })
const getHook = (fn) => {
  let action
  renderToStaticMarkup(
    React.createElement(function ReadAction() {
      action = fn()
      return null
    })
  )
  return action
}

async function exercise(surface, scenario, reversed = false, local = false, transactional = false) {
  const originalRepo = local ? localRepo : pairedRepo
  const upstream = scenario === 'upstream-origin-change'
  const originChanged = scenario === 'origin-change' || upstream
  const repo = upstream
    ? {
        ...originalRepo,
        gitRemoteIdentity: {
          remoteName: 'upstream',
          remoteUrl: 'https://git.woa.com/parent/repo.git',
          originCanonicalKey: 'git.woa.com/test/repo'
        }
      }
    : originalRepo
  const owner = repo.executionHostId
  const twin = local ? pairedRepo : localRepo
  const row = { ...originalRow, hostId: owner }
  const isFolder = surface === 'folder'
  folderScope = isFolder
    ? {
        repoId: repo.id,
        worktreeId: row.id,
        executionHostId: owner,
        placementWorkspaceId: 'folder',
        runtimeOwnerEnvironmentId: local ? undefined : 'paired'
      }
    : null
  trace = {
    rpc: [],
    ipc: [],
    writes: [],
    refresh: [],
    opens: [],
    navigation: [],
    toasts: [],
    errors: [],
    metadataPins: [],
    metadataStatusReads: []
  }
  let checkout = { ...row }
  runtimeStatuses = new Map()
  function pair(pairingRevision, runtimeId) {
    const pairing = { id: 'paired', createdAt: 1, pairingRevision, runtimeId }
    replaceRuntimeEnvironmentRevisions([pairing])
    state.runtimeEnvironments = [pairing]
    runtimeStatuses.set(pairing.id, {
      status: { runtimeId },
      connectionGeneration: pairingRevision
    })
  }
  state = {
    repos: reversed ? [repo, twin] : [twin, repo],
    activeWorktreeId: isFolder ? 'folder' : row.id,
    activeWorkspaceExecutionHostId: owner,
    activeTabId: 'editor',
    activeView: 'workspace',
    rightSidebarOpen: true,
    rightSidebarTab: isFolder ? 'source-control' : surface,
    getKnownWorktreeById: (id, host) => (id === row.id && host === owner ? checkout : undefined)
  }
  replaceRuntimeEnvironmentRevisions([])
  pair(1, 'R')
  global.window = {
    api: {
      hostedReview: {
        create: (...args) => {
          trace.ipc.push(args)
          received()
          return receipt
        },
        createStacked: (...args) => trace.ipc.push(args),
        getCreationEligibility: () => Promise.resolve(eligibility)
      }
    }
  }
  let received, finish, visibleReview
  let createCalls = 0
  const dispatched = new Promise((resolve) => {
    received = resolve
  })
  const receipt = new Promise((resolve) => {
    finish = resolve
  })
  send = (target, method, params, options) => {
    assert.equal(target.environmentId, 'paired')
    options.beforeSend?.()
    const { runtimeId, pairingRevision } = state.runtimeEnvironments[0]
    assert.equal(options.expectedEnvironmentPairingRevision, pairingRevision)
    assert.equal(options.expectedEnvironmentRuntimeId, runtimeId)
    trace.rpc.push([method, params, runtimeId, pairingRevision])
    if (method === 'hostedReview.getCreationEligibility') {
      return Promise.resolve({
        ...eligibility,
        review: visibleReview ?? null,
        defaultBaseRef: 'refs/heads/topic',
        canCreate: !visibleReview,
        blockedReason: visibleReview ? 'existing_review' : null,
        nextAction: visibleReview ? 'open_existing_review' : null,
        reviewLookupOutcome: visibleReview ? 'found' : 'not_found'
      })
    }
    assert.equal(method, 'hostedReview.create')
    if (scenario === 'eligibility-recovery') {
      if (++createCalls === 1) {
        return Promise.reject(new Error('Connection closed after creation'))
      }
      return Promise.resolve({
        ok: true,
        number: 8,
        url: 'https://git.woa.com/test/repo/merge_requests/8',
        gongfeng: { ...review.gongfeng, iid: 8, globalId: 208 }
      })
    }
    received()
    return receipt
  }
  const actions = createHostedReviewCreation(
    () => state,
    createPairedGongfengReview(),
    () => runtimeStatuses
  )
  const readForm = () =>
    actions.getHostedReviewCreationEligibility({
      repoPath: repo.path,
      repoId: repo.id,
      repoOwnerExecutionHostId: owner,
      branch: 'topic'
    })
  const preflight = await readForm()
  if (!local) {
    assert.equal(preflight.gongfengFormOwner.runtimeId, 'R')
    assert.equal(preflight.gongfengFormOwner.pairingRevision, 1)
  }
  const disk = receiptPersistence({
    load,
    renderer,
    state,
    readRow: () => checkout,
    writeRow: (row) => {
      checkout = row
    },
    trace,
    owner,
    transactional,
    rePair: scenario === 'metadata-pairing' ? () => pair(2, 'R2') : undefined
  })
  const selectedB = { projectId: 81, projectPath: 'test/b', iid: 7, globalId: 808 }
  if (scenario === 'metadata-pairing') {
    disk.setPersistedReview(selectedB)
  }
  const panelContextKeyRef = ref('form')
  const model = {
    ...actions,
    repo,
    activeRepo: repo,
    branch: 'topic',
    branchName: 'topic',
    activeWorktreeId: row.id,
    activeWorktreePath: row.path,
    worktreePath: row.path,
    prBase: scenario === 'same-remote-branch' ? 'published' : 'topic',
    prBody: 'body',
    prTitle: 'subject',
    prDraft: false,
    prCreationDefaults: defaults,
    createComposerOpen: true,
    prImageUploadPendingRef: ref(false),
    createPrInFlightRef: ref(null),
    mountedRef: ref(true),
    panelContextKey: 'form',
    panelContextKeyRef,
    hostedReviewCreateCopy: { reviewLabel: 'merge request' },
    hostedReviewCreateProvider: 'gongfeng',
    hostedReviewCreation: preflight,
    operationStore: { getState: () => ({}), setState: noop },
    setIsCreatingPr: noop,
    setGitStatusRefreshNonce: noop,
    setCreatePrError: (error) => trace.errors.push(error),
    updateWorktreeMeta: async (id, updates, options) => {
      assert.equal(options.executionHostId, owner)
      assert.equal(options.shouldApply({ ...checkout, branch: 'refs/heads/unrelated' }), false)
      assert.equal(
        options.shouldApply({ ...checkout, hostId: local ? pairedOwner : 'local' }),
        false
      )
      return disk.update(id, updates, options)
    },
    fetchHostedReviewForBranch: async (path, branch, options) => {
      trace.refresh.push([path, branch, options.repoOwnerExecutionHostId])
    },
    setRightSidebarTab: (tab) => trace.navigation.push(tab),
    setRightSidebarOpen: noop
  }
  if (isFolder) {
    Object.assign(state, actions, {
      updateWorktreeMeta: model.updateWorktreeMeta,
      fetchHostedReviewForBranch: model.fetchHostedReviewForBranch
    })
    const { useSourceControlStoreActions } = load(
      path.join(sidebar, 'source-control/listing/use-store-actions')
    )
    const scoped = getHook(useSourceControlStoreActions)
    Object.assign(model, {
      createHostedReview: scoped.createHostedReview,
      updateWorktreeMeta: scoped.updateWorktreeMeta,
      fetchHostedReviewForBranch: scoped.fetchHostedReviewForBranch
    })
  }
  const formAction = () =>
    getHook(
      () =>
        (surface === 'checks'
          ? useChecksPanelCreateReview(model)
          : useSourceControlHostedReviewCreation({
              ...model,
              ...useSourceControlHostedReviewCreated(model)
            })
        ).handleCreatePullRequest
    )
  let submit = formAction()
  if (scenario === 'eligibility-recovery') {
    await submit()
    assert.equal(createCalls, 1)
    assert.deepEqual(trace.writes, [])
    assert.deepEqual(trace.refresh, [])
    visibleReview = { number: review.number, url: review.url, gongfeng: review.gongfeng }
    const whileOpen = await readForm()
    assert.equal(whileOpen.canCreate, false)
    assert.equal(whileOpen.review.gongfeng.globalId, 207)
    visibleReview = undefined
    model.hostedReviewCreation = await readForm()
    assert.equal(model.hostedReviewCreation.canCreate, true)
    await formAction()()
    assert.equal(createCalls, 2)
    assert.equal(
      trace.rpc.filter(([method]) => method === 'hostedReview.getCreationEligibility').length,
      4
    )
    assert.deepEqual(trace.writes, [
      [
        row.id,
        { linkedGongfengMR: { projectPath: 'test/repo', projectId: 12, iid: 8, globalId: 208 } }
      ]
    ])
    assert.deepEqual(trace.ipc, [])
    return
  }
  const replacedPairing = scenario === 'pairing-change' || scenario === 'runtime-change'
  if (replacedPairing) {
    const revision = scenario === 'pairing-change' ? 2 : 1
    const runtimeId = scenario === 'runtime-change' ? 'R2' : 'R'
    pair(revision, runtimeId)
    await submit()
    assert.equal(trace.ipc.length, 0)
    assert.equal(trace.rpc.length, 1)
    const notice = trace.errors.findLast(Boolean)
    assert.match(typeof notice === 'string' ? notice : notice.message, /refresh/i)
    model.hostedReviewCreation = await readForm()
    assert.deepEqual(
      model.hostedReviewCreation.gongfengCreateIdentity,
      preflight.gongfengCreateIdentity
    )
    assert.equal(model.hostedReviewCreation.gongfengFormOwner.pairingRevision, revision)
    assert.equal(model.hostedReviewCreation.gongfengFormOwner.runtimeId, runtimeId)
    submit = formAction()
  }
  if (scenario === 'missing-owner') {
    state.repos = [twin]
  }
  const running = submit()
  if (scenario === 'missing-owner' || scenario === 'same-remote-branch') {
    await running
    assert.equal(trace.rpc.length, 1)
    assert.equal(trace.ipc.length, 0)
    assert.ok(trace.errors.filter(Boolean).length)
    return
  }
  await Promise.race([
    dispatched,
    running.then(() => {
      throw new Error('submission returned before dispatch')
    })
  ])
  const input = local ? trace.ipc.at(-1)[0] : trace.rpc.at(-1)[1]
  assert.equal(Object.hasOwn(input, 'gongfengFormOwner'), false)
  if (!local) {
    assert.deepEqual(trace.rpc.at(-1).slice(2), [
      scenario === 'runtime-change' ? 'R2' : 'R',
      scenario === 'pairing-change' ? 2 : 1
    ])
  }
  assert.deepEqual(input.expectedGongfeng, identity)
  assert.equal(input.head, 'topic')
  assert.equal(input.base, 'topic')
  if (scenario === 'branch' || scenario === 'existing-branch') {
    checkout = { ...checkout, branch: 'refs/heads/other' }
  }
  if (scenario === 'replaced') {
    checkout = { ...checkout, instanceId: 'two' }
  }
  if (scenario === 'removed') {
    state.repos = [twin]
  }
  if (originChanged) {
    const gitRemoteIdentity = upstream
      ? { ...repo.gitRemoteIdentity, originCanonicalKey: 'git.woa.com/test/b' }
      : { remoteName: 'origin', remoteUrl: 'https://git.woa.com/test/b.git' }
    state.repos = [{ ...repo, gitRemoteIdentity }, twin]
    disk.setPersistedReview(selectedB)
  }
  if (scenario === 'workspace') {
    state.activeWorktreeId = 'another'
  }
  if (scenario === 'host') {
    state.activeWorkspaceExecutionHostId = 'local'
  }
  if (scenario === 'sidebar') {
    state.rightSidebarTab = 'files'
  }
  if (scenario === 'tab') {
    state.activeTabId = 'another-editor'
  }
  if (scenario === 'view') {
    state.activeView = 'tasks'
  }
  if (scenario === 'existing' || scenario === 'existing-branch') {
    finish({ ok: false, code: 'already_exists', existingReview: review })
  } else {
    finish({ ...review, ok: true })
  }
  await running
  const canLink =
    !originChanged &&
    !['branch', 'existing-branch', 'replaced', 'removed', 'metadata-pairing'].includes(scenario)
  const foreground = replacedPairing || ['normal', 'existing'].includes(scenario)
  assert.equal(trace.ipc.length, Number(local))
  if (scenario === 'metadata-pairing' || originChanged) {
    assert.deepEqual(disk.read(), selectedB)
    assert.equal(disk.writes(), 0)
    if (scenario === 'metadata-pairing') {
      assert.deepEqual(trace.metadataStatusReads, [1, 2])
    }
  }
  assert.equal(trace.writes.length, Number(canLink))
  if (canLink) {
    assert.deepEqual(trace.writes[0], [
      row.id,
      { linkedGongfengMR: { projectPath: 'test/repo', projectId: 12, globalId: 207, iid: 7 } }
    ])
    assert.deepEqual(trace.refresh, [[repo.path, 'topic', owner]])
    assert.deepEqual(disk.read(), trace.writes[0][1].linkedGongfengMR)
    if (!local) {
      assert.deepEqual(trace.metadataPins, [trace.rpc.at(-1).slice(2)])
    }
  } else {
    assert.deepEqual(trace.refresh, [])
  }
  assert.equal(trace.opens.length, Number(foreground && scenario !== 'existing'))
  assert.deepEqual(
    trace.navigation,
    surface !== 'checks' && foreground ? [isFolder ? 'pr-checks' : 'checks'] : []
  )
  if (!foreground || scenario === 'existing') {
    const [[label, { action }]] = trace.toasts
    assert.ok(label.includes('!7'))
    if (scenario.startsWith('existing')) {
      assert.ok(label.includes('already open'))
    }
    action.onClick()
    assert.equal(trace.opens.at(-1)[0], review.url)
  }
}

async function run() {
  for (const surface of ['checks', 'source-control']) {
    for (const scenario of [
      'normal',
      'existing',
      'branch',
      'existing-branch',
      'replaced',
      'removed',
      'workspace',
      'host',
      'sidebar',
      'tab',
      'view',
      'missing-owner',
      'same-remote-branch',
      'pairing-change',
      'runtime-change',
      'eligibility-recovery'
    ]) {
      await exercise(surface, scenario)
    }
    await exercise(surface, 'normal', true)
    console.log(
      `${surface}: 14 creation/receipt scenarios, 2 retained-form host changes and eligibility-only recovery passed`
    )
  }
  for (const surface of ['checks', 'source-control', 'folder']) {
    for (const transactional of [false, true]) {
      await exercise(surface, 'metadata-pairing', false, false, transactional)
      await exercise(surface, 'origin-change', false, false, transactional)
      await exercise(surface, 'origin-change', false, true, transactional)
      await exercise(surface, 'upstream-origin-change', false, true, transactional)
      await exercise(surface, 'upstream-origin-change', false, false, transactional)
      await exercise(surface, 'normal', false, true, transactional)
      await exercise(surface, 'normal', false, false, transactional)
    }
    console.log(
      `${surface}: simple and transactional metadata pairing change, local/paired project switches and positive controls passed`
    )
  }
  const { ChecksPanelReviewHeader } = load(
    path.join(sidebar, 'checks-panel/presentation/review-header')
  )
  const { HostedReviewHeaderLink } = load(
    path.join(sidebar, 'source-control/review/hosted-review-header-chrome')
  )
  const { GongfengTaskResults } = load(
    path.join(renderer, 'components/task-page/gongfeng/GongfengTaskResults')
  )
  const item = { id: 207, iid: 7, kind: 'mr', title: 'test', state: 'open', url: review.url }
  for (const element of [
    React.createElement(ChecksPanelReviewHeader, { review }),
    React.createElement(HostedReviewHeaderLink, { review }),
    React.createElement(GongfengTaskResults, {
      projectPath: 'test/repo',
      options: { page: 1, kind: 'mr' },
      result: { ok: true, value: { items: [item] } }
    })
  ]) {
    assert.match(renderToStaticMarkup(element), /!7/)
  }
  console.log('Checks header, Source Control header and Tasks MR row render !7')
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
