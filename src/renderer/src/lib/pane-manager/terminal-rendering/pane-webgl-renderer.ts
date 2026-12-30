import type { WebglAddon } from '@xterm/addon-webgl'
import type { ManagedPaneInternal } from '../pane-manager-types'
function canAttachPaneWebgl(pane: ManagedPaneInternal): boolean {
  return (
    pane.gpuRenderingEnabled &&
    !pane.webglDisabledAfterContextLoss &&
    !pane.webglAttachFailedSinceRecovery &&
    shouldUseTerminalWebgl(pane)
  )
}

/** A DOM renderer standing in for WebGL has wider cells; fitting with them sends the PTY a width it then loses. */
export function paneCellMeasurement(pane: ManagedPaneInternal): PaneCellMeasurement {
  // Hidden fits generally do not resize the PTY. Keep its grid through policy changes and prewarm.
  if (pane.webglAttachmentDeferred && pane.lastFitUsedWebgl !== undefined) {
    if (pane.lastFitUsedWebgl) {
      return 'hidden-webgl'
    }
    return pane.webglAddon ? 'prewarm' : 'dom'
  }
  if (pane.webglAddon) {
    return 'webgl'
  }
  return canAttachPaneWebgl(pane) && !isTerminalWebglAddonLoadExhausted() ? 'pending-webgl' : 'dom'
}

export function attachWebglAfterFitIfMissing(pane: ManagedPaneInternal): void {
  // Successful fits let measurable DOM-stuck panes heal after missed reveal or transient fallback; honor actual attach-failure latches until recovery boundaries.
  if (
    !pane.webglAddon &&
    !pane.webglAttachmentDeferred &&
    !pane.webglReparentReattachPending &&
    canAttachPaneWebgl(pane)
  ) {
    attachWebglAndRefit(pane, 'webgl-fit-attach')
  }
}

setPaneFitWebglAttachHook(attachWebglAfterFitIfMissing)

export function attachWebgl(pane: ManagedPaneInternal, reservation?: 'prewarm'): void {
  pane.webglReparentReattachPending = false
  if (
    !ENABLE_WEBGL_RENDERER ||
    !pane.gpuRenderingEnabled ||
    !shouldUseTerminalWebgl(pane) ||
    (pane.webglAttachmentDeferred && !reservation) ||
    pane.webglDisabledAfterContextLoss ||
    pane.webglAttachFailedSinceRecovery
  ) {
    // Dispose before nulling; leaked addons paint stale frames while atlas recovery/reattach/diagnostics incorrectly treat them as DOM.
    disposeWebgl(pane, { refreshDimensions: true })
    return
  }
  disposeWebgl(pane)
  // Only WebGL atlases cache glyphs drawn before the face loads; DOM panes repaint on their own.
  watchTerminalSymbolsFontLoad()
  const WebglAddonConstructor = getTerminalWebglAddonConstructor()
  if (!WebglAddonConstructor) {
    // Opening before lazy resolution parks here; the load continuation attaches, with the fit hook as backstop.
    panesAwaitingWebglAddon.set(pane.terminal, { pane, reservation })
    void primeTerminalWebglAddon()
    return
  }
  let webglAddon: WebglAddon | null = null
  try {
    webglAddon = new WebglAddonConstructor()
    const addon = webglAddon
    addon.onContextLoss(() => {
      console.warn(
        '[terminal] WebGL context lost for pane',
        pane.id,
        '— falling back to DOM renderer'
      )
      // Context loss proves an atlas wipe rather than missed repaint. Record it with census counts because GPU death affects all panes and crash crumbs coalesce.
      const census = getLivePaneCensus()
      const lossesInWindow = recordPaneWebglContextLoss(pane)
      recordTerminalWebglDiagnostic('webgl-context-loss', {
        paneId: pane.id,
        lossesInWindow,
        livePanes: census.panes,
        livePaneManagers: census.managers
      })
      // Use DOM until resume/settled reveal; the shared loss window bounds unstable retries.
      pane.webglDisabledAfterContextLoss = true
      disposeWebgl(pane, { refreshDimensions: true })
    })
    addon.onAddTextureAtlasCanvas((page) => handleTerminalWebglAtlasPage(page, pane))
    addon.onChangeTextureAtlas(() => {
      noteTerminalWebglAtlasChange(pane)
      requestAtlasChangeIntegrityCheck(pane, addon)
    })
    pane.terminal.loadAddon(addon)
    pane.webglAddon = addon
    trackTerminalWebglAtlasPane(pane)
    const canvas = getXtermWebglCanvas(addon)
    if (canvas) {
      observePaneWindowsWebglContextRestored(canvas, pane, addon, (target) =>
        disposeWebgl(target, { refreshDimensions: true })
      )
      // Why: active and prewarmed hidden worktrees keep their backing; other hidden ones release GPU surfaces after 30s.
      releaseWebglCanvasBackingWhileHidden(
        canvas,
        () => {
          const hiddenSurface = pane.container.closest('[data-worktree-surface-hidden]')
          return hiddenSurface === null || canReleaseHiddenWorktreeWebglBacking(hiddenSurface)
        },
        (devicePixelSize) => restoreReleasedPaneWebglCanvas(pane, devicePixelSize),
        {
          ...createHiddenWebglReleaseHooks(addon),
          isSynchronizedFrameActive: () => isPaneHoldingSynchronizedFrame(pane),
          isVisible: () => pane.container.closest('[data-worktree-surface-hidden]') === null
        },
        pane.terminal,
        (onReleasable) => {
          const hiddenSurface = pane.container.closest('[data-worktree-surface-hidden]')
          return hiddenSurface
            ? subscribeHiddenWorktreeSurfaceReleasable(hiddenSurface, onReleasable)
            : null
        }
      )
    }
    refreshTerminalAfterWebglAttach(pane)
  } catch (err) {
    if (pane.terminalGpuAcceleration === 'auto') {
      // One failed auto attach keeps new auto panes on DOM until GPU settings change.
      suggestedRendererType = 'dom'
    }
    pane.webglAttachFailedSinceRecovery = true
    console.warn('[terminal] WebGL unavailable for pane', pane.id, '— using DOM renderer:', err)
    untrackTerminalWebglAtlasPane(pane)
    releaseXtermWebglContext(webglAddon, stopReleasingWebglCanvasBacking)
    try {
      webglAddon?.dispose()
    } catch {}
    pane.webglAddon = null
    return
  }
  // Outside the try: a new renderer uploads the whole shared atlas, and a failed check must not latch DOM.
  verifyPaneWebglAtlasIntegrity(pane, 'attach')
}
