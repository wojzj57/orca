// Isolated interaction tests for runRecoveryUI. Synthetic dialog/operations only, no windows.

import { describe, expect, it, vi } from 'vitest'
import { fingerprintOf, runRecoveryUI } from './index'
import { confirmationPreconditions } from './confirmation-gate'
import { parseDialogResponse } from './windows-dialog'
import type {
  RecoveryDialogRequest,
  RecoveryDialogResponse,
  RecoveryOperations,
  RecoveryOutcome,
  RecoverySubmitAuthorization,
  RunRecoveryUIOptions
} from './types'
import { chooseRequest, formatTime } from './view-model'
import {
  authorize,
  buildConfirmation,
  cancel,
  close,
  confirmation,
  interrupt,
  mintAuthorization,
  requiredOutcome,
  snapshot,
  verdictText,
  status,
  target
} from './test-support'

type Script = {
  responses: (RecoveryDialogResponse | null)[]
  shown: RecoveryDialogRequest[]
}

function dialog(script: Script): RunRecoveryUIOptions['dialog'] {
  return {
    show: async (request: RecoveryDialogRequest) => {
      script.shown.push(request)
      const response = script.responses.shift() ?? cancel()
      // Mirror the real host: bind the synthetic verdict to the request's trusted context.
      if (
        response.kind === 'authorize' &&
        response.authorization &&
        request.context?.stateFingerprint
      ) {
        return {
          ...response,
          authorization: {
            ...response.authorization,
            operationId: request.context.operationId ?? response.authorization.operationId,
            stateFingerprint: request.context.stateFingerprint
          }
        }
      }
      if (response.kind === 'authorize' && response.authorization) {
        return {
          ...response,
          authorization: {
            ...response.authorization,
            operationId: request.context?.operationId ?? '',
            stateFingerprint: request.context?.stateFingerprint ?? ''
          }
        }
      }
      if (response.kind === 'authorize' && response.authorization) {
        return {
          ...response,
          authorization: {
            ...response.authorization,
            operationId: request.context?.operationId ?? '',
            stateFingerprint: request.context?.stateFingerprint ?? ''
          }
        }
      }
      return response
    }
  }
}

function makeOperations(extra: Partial<RecoveryOperations> = {}): RecoveryOperations {
  return {
    snapshot: async () => snapshot(),
    run: async () => ({ ok: true }),
    cancel: async () => ({ ok: true, code: 'cancelled' }),
    ...extra
  }
}

function makeUI(
  script: Script,
  operations: Partial<RecoveryOperations> = {},
  extra: Partial<RunRecoveryUIOptions> = {}
): RunRecoveryUIOptions {
  return { operations: makeOperations(operations), dialog: dialog(script), ...extra }
}

const CHOOSE = { targets: [target('official'), target('previousFork')], status: status() }
const FP = fingerprintOf({
  status: CHOOSE.status,
  snapshot: { status: CHOOSE.status, problems: [], targets: CHOOSE.targets }
})

function text(request: RecoveryDialogRequest): string {
  return [request.heading, ...request.body].join('\n')
}

describe('Orcab 恢复交互界面（隐藏、合成、显式状态动作）', () => {
  it('shows brand, versions, backup time, data impact, unavailable reasons and cancel', async () => {
    const script: Script = { responses: [cancel()], shown: [] }
    const bad = target('previousFork', { unavailableReason: '签名校验失败' })
    const operations = makeOperations({
      snapshot: async () => ({
        targets: [target('official'), bad],
        status: status(),
        problems: ['空间不足']
      })
    })
    const result = await runRecoveryUI(makeUI(script, {}, { operations }))
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('取消')
    const first = script.shown[0]!
    expect(first.title).toBe('Orcab 恢复')
    expect(first.context?.operationId).toBe('op-1')
    expect(typeof first.context?.stateFingerprint).toBe('string')
    expect(formatTime('2026-12-20T08:00:00.000Z')).toBe('2026-12-20T08:00:00.000Z')
    expect(text(first)).toContain('备份时间')
    expect(text(first)).toContain('不能使用：签名校验失败')
    expect(first.actions.map((a) => a.id)).toEqual(['selectTarget', 'cancel'])
  })

  it('no available targets takes a real prompt/exit path with no run and no cancel', async () => {
    const script: Script = { responses: [close()], shown: [] }
    const run = vi.fn(async (_request: unknown) => ({ ok: true }))
    const cancelOp = vi.fn(async () => ({ ok: true, code: 'cancelled' }))
    const result = await runRecoveryUI(
      makeUI(script, {
        snapshot: async () => ({ targets: [], status: status() }),
        run,
        cancel: cancelOp
      })
    )
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('没有可用的恢复目标')
    expect(script.shown.some((r) => text(r).includes('没有可用的恢复目标'))).toBe(true)
    expect(run).not.toHaveBeenCalled()
    expect(cancelOp).not.toHaveBeenCalled()
  })

  it('closing, timing out, unknown responses and progress-only verdicts never submit', async () => {
    const progressOnly: RecoveryDialogResponse = { actionId: null, kind: 'progress' }
    for (const verdict of [cancel(), close(), interrupt(), progressOnly, null]) {
      const script: Script = { responses: [verdict], shown: [] }
      const run = vi.fn(async (_request: unknown) => ({ ok: true }))
      const cancelOp = vi.fn(async () => ({ ok: true, code: 'cancelled' }))
      const result = await runRecoveryUI(
        makeUI(script, {
          snapshot: async () => ({
            targets: [target('official'), target('previousFork')],
            status: status()
          }),
          run,
          cancel: cancelOp
        })
      )
      expect(result.ok).toBe(false)
      expect(run).not.toHaveBeenCalled()
      expect(cancelOp).toHaveBeenCalledTimes(1)
    }
  })

  it('one explicit authorization produces exactly one backend execution', async () => {
    const choose: RecoveryDialogRequest = {
      ...chooseRequest({ targets: [target('official'), target('previousFork')], status: status() }),
      context: { operationId: 'op-1', stateFingerprint: FP }
    }
    const script: Script = {
      responses: [authorize(choose, 'selectTarget', 'official'), close()],
      shown: []
    }
    const run = vi.fn(async (_request: unknown) => ({ ok: true }))
    const result = await runRecoveryUI(makeUI(script, { run }))
    expect(result.ok).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
    expect(script.shown.some((r) => r.state === 'result')).toBe(true)
  })

  it('normal reuse and snapshot confirmation each reach the backend exactly once', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const choose: RecoveryDialogRequest = {
      ...chooseRequest(snap),
      context: { operationId: 'op-1', stateFingerprint: FP }
    }
    const reuse: Script = {
      responses: [authorize(choose, 'selectTarget', 'official'), close()],
      shown: []
    }
    const reuseRun = vi.fn(async (_request: unknown) => ({ ok: true }))
    const reuseResult = await runRecoveryUI(makeUI(reuse, { run: reuseRun }))
    expect(reuseResult.ok).toBe(true)
    expect(reuseRun).toHaveBeenCalledTimes(1)

    let calls = 0
    const script: Script = {
      responses: [authorize(choose, 'selectTarget', 'previousFork'), null, null],
      shown: []
    }
    const builder = vi.fn(buildConfirmation)
    const snapRun = vi.fn(async (_request: unknown) =>
      calls++ === 0 ? requiredOutcome() : { ok: true }
    )
    const dialogHost: RunRecoveryUIOptions['dialog'] = {
      show: async (request: RecoveryDialogRequest) => {
        script.shown.push(request)
        if (request.state === 'confirm') {
          return authorize(request, 'confirm')
        }
        return script.responses.shift() ?? cancel()
      }
    }
    const result = await runRecoveryUI({
      operations: makeOperations({ run: snapRun }),
      dialog: dialogHost,
      buildConfirmation: builder
    })
    expect(result.ok).toBe(true)
    expect(snapRun).toHaveBeenCalledTimes(2)
    expect(builder).toHaveBeenCalledTimes(1)
    expect(script.shown.some((r) => r.state === 'confirm')).toBe(true)
  })

  it('stale, duplicate and changed-state authorizations are not replayed', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const choose: RecoveryDialogRequest = {
      ...chooseRequest(snap),
      context: { operationId: 'op-1', stateFingerprint: FP }
    }
    const fresh: RecoveryDialogResponse = {
      actionId: 'selectTarget',
      targetId: 'official',
      kind: 'authorize',
      authorization: {
        nonce: 'fresh-1',
        kind: 'selectTarget',
        targetId: 'official',
        operationId: 'op-1',
        stateFingerprint: FP
      }
    }
    const staleAuth: RecoverySubmitAuthorization = {
      nonce: 'stale',
      kind: 'selectTarget',
      targetId: 'official',
      operationId: 'op-1',
      stateFingerprint: 'old-fp'
    }
    const stale: RecoveryDialogResponse = { ...fresh, authorization: staleAuth }
    const wrongAuth: RecoverySubmitAuthorization = {
      nonce: 'other-op',
      kind: 'selectTarget',
      targetId: 'official',
      operationId: 'op-other',
      stateFingerprint: FP
    }
    const wrongOperation: RecoveryDialogResponse = { ...fresh, authorization: wrongAuth }
    const unbound: RecoveryDialogResponse = {
      ...fresh,
      authorization: undefined,
      kind: 'authorize'
    }
    for (const response of [stale, wrongOperation, unbound]) {
      const script: Script = { responses: [response], shown: [] }
      const run = vi.fn(async (_request: unknown) => ({ ok: true }))
      const strict = {
        show: async (r: RecoveryDialogRequest) => {
          script.shown.push(r)
          return response
        }
      }
      const result = await runRecoveryUI({ operations: makeOperations({ run }), dialog: strict })
      expect(result.ok).toBe(false)
      expect(run).not.toHaveBeenCalled()
    }
    const dupAuth: RecoverySubmitAuthorization = {
      nonce: 'dup',
      kind: 'selectTarget',
      targetId: 'official',
      operationId: 'op-1',
      stateFingerprint: FP
    }
    const sameNonce: RecoveryDialogResponse = { ...fresh, authorization: dupAuth }
    expect(
      mintAuthorization(
        'selectTarget',
        { ...choose, context: { operationId: 'op-1', stateFingerprint: FP } },
        'official'
      )?.kind
    ).toBe('selectTarget')
    const twice: Script = { responses: [sameNonce], shown: [] }
    const run = vi.fn(async (_request: unknown) => ({ ok: true }))
    const result = await runRecoveryUI(makeUI(twice, { run }))
    expect(result.ok).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('a changed backend state requires re-evaluation and does not replay a consumed confirmation', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const choose: RecoveryDialogRequest = {
      ...chooseRequest(snap),
      context: { operationId: 'op-1', stateFingerprint: FP }
    }
    let calls = 0
    const script: Script = {
      responses: [authorize(choose, 'selectTarget', 'previousFork')],
      shown: []
    }
    const seenFingerprints: string[] = []
    const dialogHost: RunRecoveryUIOptions['dialog'] = {
      show: async (request: RecoveryDialogRequest) => {
        script.shown.push(request)
        seenFingerprints.push(request.context?.stateFingerprint ?? '')
        if (request.state === 'confirm') {
          return authorize(request, 'confirm')
        }
        return script.responses.shift() ?? cancel()
      }
    }
    const result = await runRecoveryUI({
      operations: makeOperations({
        run: async () =>
          calls++ === 0
            ? requiredOutcome()
            : requiredOutcome({ confirmation: confirmation({ differencesHash: 'hash-2' }) })
      }),
      dialog: dialogHost,
      buildConfirmation
    })
    expect(result.ok).toBe(false)
    expect(new Set(seenFingerprints).size).toBeGreaterThan(1)
    expect(calls).toBeGreaterThanOrEqual(2)
  })

  it('missing operationId or untrusted state shows explicit diagnosis and mints no token', async () => {
    const snap = {
      targets: [target('official'), target('previousFork')],
      status: status({ operationId: undefined })
    }
    for (const outcome of [
      requiredOutcome({ state: status({ operationId: undefined }) }),
      requiredOutcome({ state: null })
    ]) {
      const run = vi.fn(async (_request: unknown) => outcome)
      const builder = vi.fn(buildConfirmation)
      const shown: RecoveryDialogRequest[] = []
      const dialogHost: RunRecoveryUIOptions['dialog'] = {
        show: async (request: RecoveryDialogRequest) => {
          shown.push(request)
          // Only the outermost WinForms verdict is simulated; no authorization is invented here.
          const verdict =
            request.state === 'choose'
              ? verdictText('selectTarget', 'previousFork')
              : verdictText('confirm')
          return parseDialogResponse(verdict, request)
        }
      }
      const result = await runRecoveryUI({
        operations: makeOperations({ snapshot: async () => snap, run }),
        dialog: dialogHost,
        buildConfirmation: builder
      })
      expect(result.ok).toBe(false)
      expect(result.reason).toContain('取消')
      expect(builder).not.toHaveBeenCalled()
      expect(run).toHaveBeenCalledTimes(0)
      const gate = confirmationPreconditions(
        { operations: makeOperations(), dialog: dialogHost, buildConfirmation: builder },
        { status: null, outcome }
      )
      expect(gate.reasons.join(' ')).toContain('operationId')
      expect(gate.ok).toBe(false)
    }
  })

  it('never claims success without a backend ok:true', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const choose: RecoveryDialogRequest = {
      ...chooseRequest(snap),
      context: { operationId: 'op-1', stateFingerprint: FP }
    }
    const script: Script = {
      responses: [authorize(choose, 'selectTarget', 'official'), close()],
      shown: []
    }
    const failure: RecoveryOutcome = { ok: false, code: 'switch-failed', details: ['共享冲突'] }
    const result = await runRecoveryUI(makeUI(script, { run: async () => failure }))
    expect(result.ok).toBe(false)
    expect(script.shown.map(text).join('\n')).toContain('共享冲突')
    expect(script.shown.map(text).join('\n')).not.toContain('后端确认恢复完成')
  })

  it('refuses missing operations', async () => {
    const script: Script = { responses: [], shown: [] }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: synthetic missing-operations case.
    const bare = await runRecoveryUI({ operations: {} as never, dialog: dialog(script) })
    expect(bare.ok).toBe(false)
    expect(bare.reason).toContain('缺少受限恢复操作')
  })
})
