// Windows native dialog host for the standalone Orcab recovery program.
// Uses only Windows built-in PowerShell + System.Windows.Forms; the script is a fixed literal and
// every title/heading/body/action arrives as JSON data on stdin, never as generated script text.
// No Electron, no network, no system Node (Bun-compiled), no external code/paths/adapters,
// no elevation, no execution-policy change, no credentials.

import { spawn } from 'node:child_process'
import { RECOVERY_TARGET_IDS } from './types'
import { mintAuthorization, safeDialogCancel } from './dialog-authorization'
import type {
  RecoveryDialogAction,
  RecoveryDialogHost,
  RecoveryDialogRequest,
  RecoveryDialogResponse,
  RecoveryTargetId
} from './types'

export { consumeAuthorization, safeDialogCancel } from './dialog-authorization'

export const WINDOWS_DIALOG_PROGRAM = 'powershell.exe'
export const WINDOWS_DIALOG_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  '__ORCAB_DIALOG_SCRIPT__'
] as const
export const WINDOWS_DIALOG_TIMEOUT_MS = 10 * 60 * 1000
const PROGRESS_AUTO_DISMISS_MS = 1500
const MAX_STDOUT_BYTES = 64 * 1024
const MAX_SCRIPT_BYTES = 16 * 1024
const DIALOG_BUTTON_WIDTH = 210
const DIALOG_BUTTON_STEP = 220

/** Fixed PowerShell program. Data only: `$req` fields are read, never evaluated as code. */
export const WINDOWS_DIALOG_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
function Write-Verdict($value) { [Console]::Out.Write(($value | ConvertTo-Json -Compress)) }
$text = [Console]::In.ReadToEnd()
try { $req = ConvertFrom-Json -InputObject $text } catch { Write-Verdict @{ actionId = $null }; exit 0 }
if ($null -eq $req -or [string]::IsNullOrEmpty([string]$req.title) -or $null -eq $req.actions) {
  Write-Verdict @{ actionId = $null }; exit 0
}
$actions = @($req.actions)
if ($actions.Count -eq 0) { Write-Verdict @{ actionId = $null }; exit 0 }
$script:chosen = $null
$script:autoClose = $false
$script:checkbox = $null
$script:confirmButton = $null
$form = New-Object System.Windows.Forms.Form
$form.Text = [string]$req.title
$form.Icon = [System.Drawing.SystemIcons]::Application
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.Width = 760
$form.Height = 580
$font = New-Object System.Drawing.Font('Microsoft YaHei', 9)
$form.Font = $font
$heading = New-Object System.Windows.Forms.Label
$heading.Text = [string]$req.heading
$heading.Font = New-Object System.Drawing.Font('Microsoft YaHei', 12, [System.Drawing.FontStyle]::Bold)
$heading.Left = 20; $heading.Top = 16; $heading.Width = 700; $heading.Height = 34
$form.Controls.Add($heading)
$lines = @($req.body) -join [Environment]::NewLine
$box = New-Object System.Windows.Forms.TextBox
$box.Multiline = $true
$box.ReadOnly = $true
$box.ScrollBars = 'Vertical'
$box.WordWrap = $true
$box.Text = [string]$lines
$box.Left = 20; $box.Top = 58; $box.Width = 700; $box.Height = 400
$form.Controls.Add($box)
if ($req.state -eq 'confirm') {
  $script:checkbox = New-Object System.Windows.Forms.CheckBox
  $script:checkbox.Text = '我已阅读差异与数据影响，明确确认恢复配套旧快照'
  $script:checkbox.Left = 20; $script:checkbox.Top = 466; $script:checkbox.Width = 700; $script:checkbox.Height = 24
  $form.Controls.Add($script:checkbox)
}
$left = 20
foreach ($action in $actions) {
  $button = New-Object System.Windows.Forms.Button
  $button.Text = [string]$action.label
  $button.Tag = $action
  $button.Left = $left; $button.Top = 500; $button.Width = ${DIALOG_BUTTON_WIDTH}; $button.Height = 32
  if ($action.id -eq 'confirm') { $script:confirmButton = $button; $button.Enabled = $false }
  $button.Add_Click({
    $a = $this.Tag
    if ($a.id -eq 'confirm' -and $null -ne $script:checkbox -and -not $script:checkbox.Checked) { return }
    $script:chosen = $a
    $form.Close()
  })
  $form.Controls.Add($button)
  $left += ${DIALOG_BUTTON_STEP}
}
if ($null -ne $script:checkbox) {
  $script:checkbox.Add_CheckedChanged({
    if ($null -ne $script:confirmButton) { $script:confirmButton.Enabled = $script:checkbox.Checked }
  })
}
if ($req.state -eq 'progress') {
  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = ${PROGRESS_AUTO_DISMISS_MS}
  $timer.Add_Tick({ $script:autoClose = $true; $timer.Stop(); $form.Close() })
  $timer.Start()
}
$form.Add_FormClosing({
  if (-not $script:autoClose -and $null -eq $script:chosen -and $req.state -eq 'progress') {
    $script:chosen = @{ id = 'interrupt' }
  }
})
[void]$form.ShowDialog()
if ($null -eq $script:chosen -and $req.state -eq 'progress') {
  Write-Verdict @{ actionId = $null; kind = 'progress' }; exit 0
}
if ($null -eq $script:chosen) { Write-Verdict @{ actionId = $null }; exit 0 }
$targetId = $null
if ($null -ne $script:chosen.targetId) { $targetId = [string]$script:chosen.targetId }
Write-Verdict @{ actionId = [string]$script:chosen.id; targetId = $targetId }
`

export type WindowsDialogExecInput = {
  program: string
  args: readonly string[]
  stdin: string
  timeoutMs: number
  windowsHide: true
}

export type WindowsDialogExecResult = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export type WindowsDialogExec = (input: WindowsDialogExecInput) => Promise<WindowsDialogExecResult>

export type CreateWindowsRecoveryDialogOptions = {
  platform?: NodeJS.Platform
  /** Injected only for isolated tests; the default spawns Windows PowerShell. */
  exec?: WindowsDialogExec
  timeoutMs?: number
}

export type WindowsRecoveryDialogHost = RecoveryDialogHost

/** Pure-ASCII JSON: Windows PowerShell 5.1 decodes stdin with the local OEM code page. */
export function escapeNonAsciiJson(value: string): string {
  return value.replace(
    /[\u0080-\uFFFF]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  )
}

/** Pure payload builder: request fields are serialized as data, never spliced into the script. */
export function buildDialogPayload(request: RecoveryDialogRequest): string {
  const json = JSON.stringify({
    title: request.title,
    heading: request.heading,
    body: request.body,
    state: request.state,
    actions: request.actions.map((action) => ({
      id: action.id,
      label: action.label,
      ...(action.targetId ? { targetId: action.targetId } : {})
    }))
  })
  return escapeNonAsciiJson(json)
}

/** Strict verdict parser: only an action present in this exact request can be returned. */
export function parseDialogResponse(
  stdout: string,
  request: RecoveryDialogRequest
): RecoveryDialogResponse {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout.trim())
  } catch {
    return { actionId: null, kind: 'cancel' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { actionId: null, kind: 'cancel' }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: JSON.parse result already narrowed to a non-array object.
  const value = parsed as { actionId?: unknown; targetId?: unknown; kind?: unknown }
  // Only the fixed script's informational progress verdict has this shape; it never authorizes.
  if (value.kind === 'progress' && value.actionId === null) {
    return { actionId: null, kind: 'progress' }
  }
  if (typeof value.actionId !== 'string') {
    return { actionId: null, kind: 'cancel' }
  }
  const action: RecoveryDialogAction | undefined = request.actions.find(
    (entry) =>
      entry.id === value.actionId &&
      ((entry.id !== 'selectTarget' && entry.id !== 'cancelPending') ||
        entry.targetId === value.targetId)
  )
  if (!action) {
    return { actionId: null, kind: 'cancel' }
  }
  if (action.id === 'selectTarget' || action.id === 'cancelPending') {
    const targetId = value.targetId
    if (
      typeof targetId !== 'string' ||
      action.targetId !== targetId ||
      !RECOVERY_TARGET_IDS.some((id: RecoveryTargetId) => id === targetId)
    ) {
      return { actionId: null, kind: 'cancel' }
    }
    const selectAuth = mintAuthorization(action.id, targetId, request)
    return selectAuth
      ? { actionId: action.id, targetId, kind: 'authorize', authorization: selectAuth }
      : { actionId: null, kind: 'cancel' }
  }
  if (action.id === 'confirm' && request.state !== 'confirm') {
    return { actionId: null, kind: 'cancel' }
  }
  if (action.id === 'confirm') {
    const confirmAuth = mintAuthorization(
      'confirm',
      request.targetId ?? action.targetId ?? 'official',
      request
    )
    return confirmAuth
      ? { actionId: 'confirm', kind: 'authorize', authorization: confirmAuth }
      : { actionId: null, kind: 'cancel' }
  }
  if (action.id === 'interrupt') {
    return { actionId: 'interrupt', kind: 'cancel' }
  }
  if (action.id === 'cancel' || action.id === 'close') {
    return { actionId: action.id, kind: 'cancel' }
  }
  return { actionId: null, kind: 'cancel' }
}

function defaultExec(): WindowsDialogExec {
  return (input) =>
    new Promise((resolve) => {
      const args = input.args.map((arg) =>
        arg === '__ORCAB_DIALOG_SCRIPT__' ? WINDOWS_DIALOG_SCRIPT : arg
      )
      let settled = false
      let stdout = ''
      let stderr = ''
      const finish = (result: WindowsDialogExecResult): void => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        resolve(result)
      }
      const child = spawn(input.program, args, {
        windowsHide: input.windowsHide,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      const timer = setTimeout(() => {
        child.kill()
        finish({ code: null, stdout: '', stderr: '', timedOut: true })
      }, input.timeoutMs)
      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length < MAX_STDOUT_BYTES) {
          stdout += chunk.toString('utf8')
        }
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_STDOUT_BYTES) {
          stderr += chunk.toString('utf8')
        }
      })
      child.on('error', (error) =>
        finish({ code: null, stdout: '', stderr: error.message, timedOut: false })
      )
      child.on('close', (code) => finish({ code, stdout, stderr, timedOut: false }))
      child.stdin?.on('error', () => {})
      child.stdin?.end(input.stdin)
    })
}

export function createWindowsRecoveryDialog(
  options: CreateWindowsRecoveryDialogOptions = {}
): WindowsRecoveryDialogHost {
  const platform = options.platform ?? process.platform
  const exec = options.exec ?? defaultExec()
  const timeoutMs = options.timeoutMs ?? WINDOWS_DIALOG_TIMEOUT_MS
  if (Buffer.byteLength(WINDOWS_DIALOG_SCRIPT, 'utf8') > MAX_SCRIPT_BYTES) {
    throw new Error('The fixed dialog script exceeds the PowerShell -Command length budget.')
  }
  return {
    show: async (request: RecoveryDialogRequest): Promise<RecoveryDialogResponse> => {
      if (platform !== 'win32' || request.actions.length === 0) {
        return safeDialogCancel(request)
      }
      let result: WindowsDialogExecResult
      try {
        result = await exec({
          program: WINDOWS_DIALOG_PROGRAM,
          args: WINDOWS_DIALOG_ARGS,
          stdin: buildDialogPayload(request),
          timeoutMs,
          windowsHide: true
        })
      } catch {
        return safeDialogCancel(request)
      }
      if (result.timedOut || result.code !== 0 || result.stderr.trim()) {
        return safeDialogCancel(request)
      }
      const response = parseDialogResponse(result.stdout, request)
      // A progress screen is informational only: it can never mint or carry submit authorization.
      if (request.state === 'progress') {
        return response.kind === 'progress'
          ? { actionId: null, kind: 'progress' }
          : safeDialogCancel(request)
      }
      return response.kind === 'authorize' ? response : safeDialogCancel(request)
    }
  }
}
