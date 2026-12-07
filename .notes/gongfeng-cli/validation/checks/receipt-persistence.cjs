const assert = require('node:assert/strict')
const path = require('node:path')

module.exports = function receiptPersistence({
  load,
  renderer,
  state,
  readRow,
  writeRow,
  trace,
  owner,
  rePair,
  transactional
}) {
  const src = path.resolve('src')
  const { createUpdateWorktreeMeta } = load(
    path.join(renderer, 'store/slices/worktrees/metadata/update-worktree-meta')
  )
  const { WorktreeSet } = load(path.join(src, 'shared/rpc-contract/workspaces/worktree-params'))
  const { normalizeWorkspaceAttachmentUpdate } = load(
    path.join(src, 'shared/workspace-attachments/workspace-attachments')
  )
  const { getLinkedWorkItemMetadata } = load(
    path.join(src, 'main/ipc/worktrees/metadata/worktree-linked-work-item-metadata')
  )
  const { runtimeCompatibilityChecks } = load(
    path.join(renderer, 'runtime/rpc/compatibility/runtime-compatibility-cache')
  )
  const { getRuntimeEnvironmentStatus } = load(
    path.join(renderer, 'runtime/rpc/compatibility/runtime-compatibility-probe')
  )
  const { RUNTIME_PROTOCOL_VERSION } = load(
    path.join(src, 'shared/remote-runtime/protocol/protocol-version')
  )
  const { WORKTREE_LINKED_ITEMS_RUNTIME_CAPABILITY } = load(
    path.join(src, 'shared/workspace-attachments/workspace-attachment-capabilities')
  )
  let disk = { ...readRow() }
  let persisted = 0
  const setPersistedReview = (linkedGongfengMR) => {
    disk = { ...disk, ...normalizeWorkspaceAttachmentUpdate(disk, { linkedGongfengMR }) }
    writeRow({ ...readRow(), ...getLinkedWorkItemMetadata(disk) })
  }
  const replay = (updates) => {
    disk = { ...disk, ...normalizeWorkspaceAttachmentUpdate(disk, updates) }
    persisted++
  }
  state.settings = {}
  state.projectGroups = []
  state.folderWorkspaces = []
  state.detectedWorktreesByRepo = {}
  state.hostedReviewCache = {}
  state.prCache = {}
  state.sortEpoch = 0
  const snapshot = () => ({ ...state, worktreesByRepo: { [readRow().repoId]: [readRow()] } })
  const set = (fn) => {
    const next = typeof fn === 'function' ? fn(snapshot()) : fn
    if (next.worktreesByRepo) {
      writeRow(next.worktreesByRepo[readRow().repoId][0])
    }
  }
  let update = createUpdateWorktreeMeta(set, snapshot)
  if (transactional) {
    const { withStatusTransaction } = load(
      path.join(renderer, 'store/status-transaction/status-transaction-boundary')
    )
    const noChange = () => () => {}
    state.agentStatusByPaneKey = {
      projection: { prepare: noChange, notify: () => {} },
      prepare: noChange,
      sharesOwner: () => true,
      changes: () => [],
      capture: () => state.agentStatusByPaneKey
    }
    withStatusTransaction((wrappedSet) => {
      update = createUpdateWorktreeMeta(wrappedSet, snapshot)
      return snapshot()
    })(set, snapshot, { subscribe: () => () => {}, setState: set })
  }
  runtimeCompatibilityChecks.clear()
  let rejectOldStatus
  window.api.worktrees = {
    updateMeta: ({ worktreeId, executionHostId, updates }) => {
      assert.equal(executionHostId, owner)
      assert.equal(worktreeId, readRow().id)
      trace.writes.push([worktreeId, updates])
      replay(updates)
    }
  }
  window.api.runtimeEnvironments = {
    call: async (rpc) => {
      if (rpc.method === 'status.get') {
        trace.metadataStatusReads.push(state.runtimeEnvironments[0].pairingRevision)
        if (rePair && !rejectOldStatus) {
          return new Promise((_, reject) => {
            rejectOldStatus = reject
          })
        }
        return {
          ok: true,
          result: {
            runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
            runtimeId: state.runtimeEnvironments[0].runtimeId,
            capabilities: [WORKTREE_LINKED_ITEMS_RUNTIME_CAPABILITY]
          }
        }
      }
      assert.equal(rpc.method, 'worktree.set')
      const { worktree, ...updates } = WorktreeSet.parse(rpc.params)
      assert.equal(rpc.selector, 'paired')
      assert.equal(worktree, `id:${readRow().id}`)
      trace.metadataPins.push([
        rpc.expectedEnvironmentRuntimeId,
        rpc.expectedEnvironmentPairingRevision
      ])
      trace.writes.push([readRow().id, updates])
      replay(updates)
      return { ok: true, result: {} }
    }
  }
  return {
    update: async (...args) => {
      if (!rePair) {
        return update(...args)
      }
      const oldProbe = getRuntimeEnvironmentStatus('paired').catch(() => {})
      const saving = update(...args)
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(readRow().linkedGongfengMR?.globalId, 808)
      assert.equal(persisted, 0)
      rePair()
      rejectOldStatus(new Error('Original host retired'))
      await oldProbe
      const outcome = await saving
      assert.deepEqual(trace.metadataStatusReads, [1, 2])
      return outcome
    },
    setPersistedReview,
    read: () => getLinkedWorkItemMetadata(JSON.parse(JSON.stringify(disk))).linkedGongfengMR,
    writes: () => persisted
  }
}
