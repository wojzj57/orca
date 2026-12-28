// Isolated, no-window tests for the native dialog host. Only the outermost WinForms verdict is
// simulated (via injected exec); parsing, authorization minting and dispatch use the real host.

import { spawn } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { fingerprintOf, runRecoveryUI } from './index'
import type {
  RecoveryDialogRequest,
  RecoveryDialogResponse,
  RecoverySubmitAuthorization
} from './types'
import { chooseRequest, confirmRequest, progressRequest } from './view-model'
import {
  buildDialogPayload,
  consumeAuthorization,
  createWindowsRecoveryDialog,
  escapeNonAsciiJson,
  parseDialogResponse,
  safeDialogCancel,
  type WindowsDialogExecInput,
  type WindowsDialogExecResult
} from './windows-dialog'
import {
  buildConfirmation,
  confirmation,
  requiredOutcome,
  status,
  target,
  verdictText
} from './test-support'

function execResult(stdout: string, extra: Partial<WindowsDialogExecResult> = {}) {
  return { code: 0, stdout, stderr: '', timedOut: false, ...extra }
}

/** Simulates only what WinForms would print; the real host does the rest. */
function winformsExec(answers: (request: RecoveryDialogRequest) => WindowsDialogExecResult) {
  const calls: WindowsDialogExecInput[] = []
  const exec = vi.fn(async (input: WindowsDialogExecInput) => {
    calls.push(input)
    const request = JSON.parse(input.stdin)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: synthetic request rebuilt from the serialized JSON payload.
    return answers({ ...request, actions: request.actions } as RecoveryDialogRequest)
  })
  return { exec, calls }
}

/** Real PowerShell 5.1 stdin channel; fixed decode probe, no WinForms, no ShowDialog, no window. */
function powershellDecode(payload: string): Promise<{ code: number; out: string; err: string }> {
  const script = `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $t=[Console]::In.ReadToEnd(); $o=ConvertFrom-Json -InputObject $t; [Console]::Out.Write(($o | ConvertTo-Json -Compress -Depth 8))`
  return new Promise((resolve) => {
    const child = spawn(
      'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    )
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')))
    child.addListener('close', (code: number | null) => resolve({ code: code ?? -1, out, err }))
    child.stdin.on('error', () => {})
    child.stdin.end(Buffer.from(payload, 'ascii'))
  })
}

describe('Windows native dialog host (isolated, no window)', () => {
  it('keeps the fixed PowerShell program and passes all user-visible text as JSON data', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const { exec, calls } = winformsExec(() => execResult(verdictText('cancel')))
    const host = createWindowsRecoveryDialog({ platform: 'win32', exec })
    await host.show(chooseRequest(snap))
    const input = calls[0]!
    expect(input.windowsHide).toBe(true)
    expect(input.args.join(' ')).not.toContain('ExecutionPolicy')
    expect(input.args.join(' ')).not.toContain('Invoke-Expression')
    const payload = JSON.parse(input.stdin)
    expect(payload.state).toBe('choose')
    expect(payload.actions.map((a: { id: string }) => a.id)).toEqual([
      'selectTarget',
      'selectTarget',
      'cancel'
    ])
  })

  it('D1: payload is pure ASCII with \\uXXXX escapes (surrogate pairs preserved)', () => {
    const raw = 'Orcab 恢复「特殊」\n第二行 "引号" 与 \\ 反斜杠 😀'
    const escaped = escapeNonAsciiJson(raw)
    expect(/[\u0080-\uFFFF]/.test(escaped)).toBe(false)
    expect(escaped).toContain('\\u6062\\u590d')
    expect(escaped).toContain('\\ud83d\\ude00')
    expect(JSON.parse(escapeNonAsciiJson(JSON.stringify(raw)))).toBe(raw)
    const request = confirmRequest(
      status({ confirmation: confirmation() }),
      target('previousFork')
    )!
    const payload = buildDialogPayload(request)
    expect(/[\u0080-\uFFFF]/.test(payload)).toBe(false)
    expect(JSON.parse(payload).body).toEqual(request.body)
  })

  it('D1/D5: real PowerShell 5.1 stdin round-trip for Chinese, non-BMP, newline, quotes and 500-line differences', async () => {
    if (process.platform !== 'win32') {
      return
    }
    const longDifferences = Array.from({ length: 500 }, (_, index) => ({
      path: `chats/路径 ${index}/「特殊」\n"引号" \\ 反斜杠 😀`,
      kind: 'note',
      at: 1730000000000 + index,
      delta: 'new'
    }))
    const confirm = confirmRequest(
      status({ confirmation: confirmation({ differences: longDifferences }) }),
      target('previousFork')
    )!
    const payload = buildDialogPayload(confirm)
    expect(/[\u0080-\uFFFF]/.test(payload)).toBe(false)
    const decoded = await powershellDecode(payload)
    expect(decoded.err).toBe('')
    expect(decoded.code).toBe(0)
    const roundTrip = JSON.parse(decoded.out)
    expect(roundTrip.title).toBe(confirm.title)
    expect(roundTrip.state).toBe(confirm.state)
    expect(roundTrip.actions).toEqual(confirm.actions)
    expect(roundTrip.body).toEqual(confirm.body)
    expect(roundTrip.body.join('\n')).toContain('😀')
    expect(roundTrip.body.join('\n')).toContain('\\ 反斜杠')
    expect(roundTrip.body.length).toBeGreaterThan(500)
  })

  it('state-based actions: affirmative verdicts authorize once, others cancel', () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const choose: RecoveryDialogRequest = {
      ...chooseRequest(snap),
      context: {
        operationId: 'op-1',
        stateFingerprint: fingerprintOf({ status: snap.status, snapshot: snap })
      }
    }
    const response = parseDialogResponse(verdictText('selectTarget', 'official'), choose)
    expect(response.kind).toBe('authorize')
    expect(response.authorization?.operationId).toBe('op-1')
    expect(response.authorization?.stateFingerprint).toBe(choose.context?.stateFingerprint)
    expect(consumeAuthorization(response, choose)?.nonce).toBe(response.authorization?.nonce)
    const confirm = confirmRequest(
      status({ confirmation: confirmation() }),
      target('previousFork')
    )!
    const confirmWithContext: RecoveryDialogRequest = {
      ...confirm,
      context: {
        operationId: 'op-1',
        stateFingerprint: 'fp',
        snapshotId: 'rp-1',
        differencesHash: 'hash-1',
        sealId: 'seal-1'
      }
    }
    const confirmed = parseDialogResponse(verdictText('confirm'), confirmWithContext)
    expect(confirmed.kind).toBe('authorize')
    expect(confirmed.authorization).toMatchObject({
      snapshotId: 'rp-1',
      differencesHash: 'hash-1',
      sealId: 'seal-1'
    })
    for (const bad of [
      '',
      'not json',
      '{}',
      verdictText('selectTarget'),
      JSON.stringify({ actionId: 'selectTarget', targetId: 'currentFork' }),
      verdictText('confirm'),
      verdictText('close'),
      verdictText('interrupt')
    ]) {
      expect(parseDialogResponse(bad, choose).kind).toBe('cancel')
    }
    const untrusted = parseDialogResponse(verdictText('selectTarget', 'official'), {
      ...choose,
      context: undefined
    })
    expect(untrusted.kind).toBe('cancel')
    expect(untrusted.authorization).toBeUndefined()
  })

  it('closing, timing out, unknown responses and process failure never authorize', async () => {
    const progress = progressRequest('switch', '', true)
    for (const result of [
      execResult(verdictText(null)),
      execResult(verdictText('interrupt')),
      execResult('not json'),
      execResult(verdictText('cancel'), { code: 1 }),
      execResult(verdictText('cancel'), { stderr: 'error' }),
      execResult(verdictText('cancel'), { timedOut: true })
    ]) {
      const { exec } = winformsExec(() => result)
      const host = createWindowsRecoveryDialog({ platform: 'win32', exec })
      const response = await host.show(progress)
      const informational =
        result.code === 0 &&
        !result.stderr.trim() &&
        !result.timedOut &&
        result.stdout === verdictText(null)
      expect(response.kind).toBe(informational ? 'progress' : 'cancel')
      expect(response.authorization).toBeUndefined()
    }
    const failing = createWindowsRecoveryDialog({
      platform: 'win32',
      exec: async () => {
        throw new Error('spawn failed')
      }
    })
    expect((await failing.show(progress)).kind).toBe('cancel')
    const nonWindows = createWindowsRecoveryDialog({
      platform: 'linux',
      exec: async () => execResult(verdictText('confirm'))
    })
    expect((await nonWindows.show(progress)).kind).toBe('cancel')
    expect(safeDialogCancel(chooseRequest({ targets: [], status: status() }))).toEqual({
      actionId: null,
      kind: 'cancel'
    })
  })

  it('normal reuse reaches the backend exactly once through the real host', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const run = vi.fn(async (_request: unknown) => ({ ok: true }))
    const cancel = vi.fn(async () => ({ ok: true, code: 'cancelled' }))
    const { exec } = winformsExec((request) => {
      if (request.state === 'choose') {
        return execResult(verdictText('selectTarget', 'official'))
      }
      return execResult(verdictText('close'))
    })
    const result = await runRecoveryUI({
      operations: { snapshot: async () => snap, run, cancel },
      dialog: createWindowsRecoveryDialog({ platform: 'win32', exec })
    })
    expect(result.ok).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
    expect(cancel).not.toHaveBeenCalled()
  })

  it('snapshot confirmation reaches the backend exactly once more through the real host', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    let calls = 0
    const run = vi.fn(async (_request: unknown) =>
      calls++ === 0 ? requiredOutcome() : { ok: true }
    )
    const cancel = vi.fn(async () => ({ ok: true, code: 'cancelled' }))
    const { exec } = winformsExec((request) => {
      if (request.state === 'choose') {
        return execResult(verdictText('selectTarget', 'previousFork'))
      }
      if (request.state === 'confirm') {
        return execResult(verdictText('confirm'))
      }
      return execResult(verdictText('close'))
    })
    const builder = vi.fn(buildConfirmation)
    const result = await runRecoveryUI({
      operations: { snapshot: async () => snap, run, cancel },
      dialog: createWindowsRecoveryDialog({ platform: 'win32', exec }),
      buildConfirmation: builder
    })
    expect(result.ok).toBe(true)
    expect(run).toHaveBeenCalledTimes(2)
    expect(builder).toHaveBeenCalledTimes(1)
    expect(cancel).not.toHaveBeenCalled()
  })

  it('cancel is zero calls; stale/duplicate/changed-state authorizations are not replayed', async () => {
    const snap = { targets: [target('official'), target('previousFork')], status: status() }
    const run = vi.fn(async (_request: unknown) => ({ ok: true }))
    const cancel = vi.fn(async () => ({ ok: true, code: 'cancelled' }))
    const { exec } = winformsExec(() => execResult(verdictText('cancel')))
    const cancelled = await runRecoveryUI({
      operations: { snapshot: async () => snap, run, cancel },
      dialog: createWindowsRecoveryDialog({ platform: 'win32', exec })
    })
    expect(cancelled.ok).toBe(false)
    expect(run).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledTimes(1)

    // A verdict bound to an old fingerprint cannot be replayed against a new state.
    const stale: RecoverySubmitAuthorization = {
      nonce: 'stale',
      kind: 'selectTarget',
      targetId: 'official',
      operationId: 'op-1',
      stateFingerprint: 'old'
    }
    const response: RecoveryDialogResponse = {
      actionId: 'selectTarget',
      kind: 'authorize',
      authorization: stale
    }
    expect(
      consumeAuthorization(response, {
        ...chooseRequest(snap),
        context: {
          operationId: 'op-1',
          stateFingerprint: fingerprintOf({ status: snap.status, snapshot: snap })
        }
      })
    ).toBeNull()
    expect(stale.stateFingerprint).toBe('old')
  })
})
