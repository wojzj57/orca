import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron as electron } from 'playwright'

const here = import.meta.dirname
const { url } = JSON.parse(await readFile('.cache/fixtures/server.json', 'utf8'))
const profile = await mkdtemp(path.join(process.cwd(), '.cache', 'checks-panel-profile-'))
const app = await electron.launch({
  args: [path.join(here, 'hidden-window.cjs')],
  env: {
    ...process.env,
    ORCA_BACKGROUND_LAUNCH: '1',
    GONGFENG_FIXTURE_PROFILE: profile,
    GONGFENG_FIXTURE_URL: `${url}/fixtures.html?worker=1`
  }
})
const results = {}
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  await page.waitForFunction(() => window.__orcaComponentFixtureHost)
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((w) => !w.isVisible())
    ),
    true
  )
  await page.evaluate(async () => {
    const { useAppStore: store } = await import('/src/store/index.ts')
    const { setRendererUiLanguage } = await import('/src/i18n/i18n.ts')
    await setRendererUiLanguage('en')
    window.sample = {
      store,
      calls: [],
      opens: [],
      controls: [],
      english: async () => {
        store.setState({ settings: { ...store.getState().settings, uiLanguage: 'en' } })
        await setRendererUiLanguage('en')
      }
    }
    const wrapped = new Set(['runtime', 'gh', 'gl', 'hostedReview', 'git', 'shell'])
    window.api = new Proxy(window.api, {
      get(target, key) {
        const api = target[key]
        if (!wrapped.has(key)) {
          return api
        }
        return new Proxy(api, {
          get(namespace, property) {
            const fn = namespace[property]
            if (typeof fn !== 'function') {
              return fn
            }
            return (...args) => {
              const sample = window.sample
              const name =
                key === 'runtime' && property === 'call'
                  ? args[0].method
                  : `${String(key)}.${String(property)}`
              sample.calls.push(name)
              if (
                key === 'gh' ||
                key === 'gl' ||
                (key === 'hostedReview' &&
                  !['forBranch', 'getCreationEligibility'].includes(property))
              ) {
                throw new Error(`Unexpected provider operation ${name}`)
              }
              if (key === 'shell' && property === 'openUrl') {
                sample.opens.push(args[0])
                return Promise.resolve()
              }
              if (name === 'gongfeng.checks') {
                const params = args[0].params
                sample.controls.push([
                  params.repo,
                  params.projectId,
                  params.globalId,
                  params.iid,
                  params.sourceProjectId,
                  params.sourceBranch
                ])
                if (sample.next) {
                  return sample.next()
                }
              }
              return fn(...args)
            }
          }
        })
      }
    })
    await window.__orcaComponentFixtureHost.render(
      'right-sidebar/checks-panel/presentation/gongfeng-checks:nonempty',
      'dark'
    )
    await window.sample.english()
  })
  const frame = page.locator('#component-fixture-frame')
  await frame.getByText('Two tests failed.').waitFor()
  assert.equal(await frame.locator('li').count(), 4)
  await frame.getByText('No log available.').first().waitFor()
  assert.equal(await frame.getByText('No log available.').count(), 3)
  assert.equal(await frame.getByRole('button').count(), 3)
  await page.evaluate(() => {
    const { store } = window.sample
    store.setState({ settings: { ...store.getState().settings, openLinksInApp: false } })
  })
  await frame.getByRole('button', { name: 'Open check details' }).click()
  await frame.getByRole('button', { name: /!7/ }).click()
  await page.waitForFunction(() => window.sample.opens.length === 2)
  results.linkDestinations = await page.evaluate(() => window.sample.opens)
  assert.deepEqual(results.linkDestinations, [
    'https://ci.example.invalid/jobs/12',
    'https://git.woa.com/example/sample/merge_requests/7'
  ])
  await frame.screenshot({ path: path.join(here, 'nonempty.png') })
  // Keep an in-flight manual read pending while a replacement MR with another source and SHA is selected.
  await page.evaluate(() => {
    const sample = window.sample
    sample.next = () =>
      new Promise((resolve) => {
        sample.finishOld = resolve
      })
  })
  await frame.locator('button:has(svg.lucide-refresh-cw)').click()
  await page.waitForFunction(() => window.sample.finishOld !== undefined)
  assert.equal(await frame.getByText('Two tests failed.').count(), 0)
  await page.evaluate(() => {
    const sample = window.sample,
      state = sample.store.getState()
    const [cacheKey, entry] = Object.entries(state.hostedReviewCache)[0]
    sample.key = cacheKey
    const first = entry.data
    const headSha = 'cd'.repeat(20)
    const review = {
      ...first,
      headSha,
      gongfeng: { ...first.gongfeng, globalId: 207, sourceProjectId: 22, sourceBranch: 'next' }
    }
    sample.reply = (result) => ({
      id: 'fixture',
      ok: true,
      result,
      _meta: { runtimeId: 'fixture' }
    })
    sample.next = async () => sample.reply({ ok: true, value: { headSha, checks: [] } })
    sample.store.setState({ hostedReviewCache: { [cacheKey]: { ...entry, data: review } } })
    sample.finishOld(
      sample.reply({
        ok: true,
        value: {
          headSha: first.headSha,
          checks: [{ name: 'Delayed result', status: 'success', description: null, url: null }]
        }
      })
    )
  })
  await frame.getByText('No checks reported for this commit.').waitFor()
  assert.equal(await frame.getByText('Delayed result').count(), 0)
  assert.equal(await frame.locator('svg.lucide-circle-check').count(), 0)
  await frame.screenshot({ path: path.join(here, 'empty.png') })
  const cache = async (patch) =>
    page.evaluate((patch) => {
      const s = window.sample,
        entry = s.store.getState().hostedReviewCache[s.key]
      s.store.setState({
        hostedReviewCache: { [s.key]: { ...entry, data: { ...entry.data, ...patch } } }
      })
    }, patch)
  for (const [code, label] of [
    ['forbidden', 'This account cannot read checks for the source project.'],
    ['network', 'Could not reach Gongfeng. Check the connection and refresh.'],
    ['not-found', 'The remote source branch could not be found.']
  ]) {
    const reads = await page.evaluate(() => window.sample.controls.length)
    await cache({ headSha: null, gongfengHeadError: code })
    await frame.getByText(label).waitFor()
    await frame.getByText('Check the release build').waitFor()
    assert.equal(await page.evaluate(() => window.sample.controls.length), reads)
  }
  await page.evaluate(() => {
    const s = window.sample
    s.next = async () => s.reply({ ok: false, error: 'disconnected' })
  })
  await cache({ headSha: 'ef'.repeat(20), gongfengHeadError: null })
  await frame.getByText('The repository host is disconnected.').waitFor()
  await frame.screenshot({ path: path.join(here, 'disconnected.png') })
  for (const state of ['closed', 'merged', 'draft', 'open']) {
    await cache({ state })
    assert.equal(await frame.getByRole('button').count(), 2)
  }
  await page.evaluate(() => window.sample.store.setState({ rightSidebarOpen: false }))
  await frame.getByText('The repository host is disconnected.').waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    const s = window.sample
    s.next = async () => s.reply({ ok: true, value: { headSha: 'ab'.repeat(20), checks: [] } })
    s.store.setState({ rightSidebarOpen: true })
  })
  await frame.getByText('No checks reported for this commit.').waitFor()
  const beforeFolder = await page.evaluate(async () => {
    const s = window.sample
    delete s.next
    const start = s.controls.length
    await window.__orcaComponentFixtureHost.render(
      'right-sidebar/checks-panel/presentation/gongfeng-checks:folder',
      'dark'
    )
    await s.english()
    return start
  })
  await frame.getByText('Sibling merge request').waitFor()
  assert.equal(await page.evaluate(() => window.sample.controls.length), beforeFolder)
  await frame.getByRole('button', { name: /Show feature MR check details/ }).click()
  await frame.getByText('Two tests failed.').waitFor()
  const sampleReads = await page.evaluate(
    (start) => window.sample.controls.slice(start).map((t) => t[0]),
    beforeFolder
  )
  assert(sampleReads.length && sampleReads.every((r) => r === 'id:sample'))
  await frame.getByRole('button', { name: /Hide feature MR check details/ }).click()
  await frame.getByRole('button', { name: /Show Sibling MR check details/ }).click()
  await frame.getByText('No checks reported for this commit.').waitFor()
  assert.equal(await frame.getByText('Two tests failed.').count(), 0)
  await frame.screenshot({ path: path.join(here, 'folder.png') })
  await frame.locator('button:has(svg.lucide-refresh-cw)').click()
  await frame.getByText('No checks reported for this commit.').waitFor()
  results.folderTargets = await page.evaluate(
    (start) => window.sample.controls.slice(start),
    beforeFolder
  )
  assert(
    results.folderTargets
      .slice(sampleReads.length)
      .every((t) => t[0] === 'id:sibling' && t[1] === 33 && t[2] === 307)
  )
  await page.evaluate(async () => {
    await window.__orcaComponentFixtureHost.render(
      'right-sidebar/checks-panel/presentation/gongfeng-checks:unpaired',
      'dark'
    )
    await window.sample.english()
    const { publicRuntimeEnvironment } =
      await import('/src/runtime/rpc/testing/paired-runtime-environment-test-fixture.ts')
    const { createCompatibleRuntimeStatusResponse } =
      await import('/src/runtime/rpc/testing/runtime-compatibility-test-fixture.ts')
    const s = window.sample
    s.pairedCalls = []
    s.reconnect = (pairingRevision) =>
      s.store.getState().setRuntimeEnvironments([
        publicRuntimeEnvironment({
          id: 'checks-host',
          runtimeId: 'sample-runtime',
          pairingRevision
        })
      ])
    window.api.runtimeEnvironments = {
      call: async ({
        method,
        selector,
        expectedEnvironmentPairingRevision,
        expectedEnvironmentRuntimeId
      }) => {
        s.pairedCalls.push({
          method,
          selector,
          pairingRevision: expectedEnvironmentPairingRevision,
          runtimeId: expectedEnvironmentRuntimeId
        })
        if (method === 'status.get') {
          return createCompatibleRuntimeStatusResponse('sample-runtime')
        }
        if (method !== 'gongfeng.checks') {
          throw new Error(`Unexpected paired method ${method}`)
        }
        const value = { headSha: 'ab'.repeat(20), checks: [] }
        if (expectedEnvironmentPairingRevision === 1) {
          return new Promise((resolve) => {
            s.releasePaired = () =>
              resolve(
                s.reply({
                  ok: true,
                  value: {
                    ...value,
                    checks: [
                      {
                        name: 'Retired host check',
                        status: 'success',
                        url: null,
                        description: null
                      }
                    ]
                  }
                })
              )
          })
        }
        return s.reply({ ok: true, value })
      }
    }
  })
  await frame.getByText('The repository host is disconnected.').waitFor()
  assert.equal(await page.evaluate(() => window.sample.pairedCalls.length), 0)
  await page.evaluate(() => window.sample.reconnect(1))
  await page.waitForFunction(() => window.sample.releasePaired !== undefined)
  await page.evaluate(() => window.sample.store.getState().setRuntimeEnvironments([]))
  await frame.getByText('The repository host is disconnected.').waitFor()
  await page.evaluate(() => {
    window.sample.reconnect(2)
    window.sample.releasePaired()
  })
  await frame.getByText('No checks reported for this commit.').waitFor()
  assert.equal(await frame.getByText('Retired host check').count(), 0)
  results.pairings = await page.evaluate(() => window.sample.pairedCalls)
  assert.deepEqual(
    results.pairings.filter((c) => c.method === 'gongfeng.checks').map((c) => c.pairingRevision),
    [1, 2]
  )
  results.calls = await page.evaluate(() => window.sample.calls)
  results.checkTargets = await page.evaluate(() => window.sample.controls)
  assert(
    results.checkTargets.some(
      ([repo, project, global, iid, source, branch]) =>
        repo === 'id:sample' &&
        project === 11 &&
        global === 207 &&
        iid === 7 &&
        source === 22 &&
        branch === 'next'
    )
  )
  assert(!results.calls.some((name) => /^(gh\.|gl\.|github\.|gitlab\.)/i.test(name)))
  results.hidden = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().every((w) => !w.isVisible())
  )
  assert(results.hidden)
  results.viewport = await page.evaluate(() => [innerWidth, innerHeight])
  await writeFile(path.join(here, 'controlled-trace.json'), `${JSON.stringify(results, null, 2)}\n`)
  console.log('Controlled renderer checks passed', results.viewport, results.checkTargets.length)
} finally {
  await app.close()
  assert.equal(path.dirname(path.resolve(profile)), path.resolve('.cache'))
  assert(path.basename(profile).startsWith('checks-panel-profile-'))
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
