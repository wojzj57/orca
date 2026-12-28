// Internal helpers for the recovery transaction. A refused or unknown result is always a stop.

import { matchesConfirmationToken } from './offline-package.mjs'
import { createHash } from 'node:crypto'
import { isHardRefusal } from './recovery-contract.mjs'

export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function sha256(value) {
  return createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex')
}

/** A port result is evidence only when it is exactly {ok:true,...}. */
export async function callPort(host, name, args) {
  try {
    const result = await host[name](args)
    if (!isRecord(result) || result.ok !== true) {
      return {
        ok: false,
        code: 'incomplete-inventory',
        details: [
          `${name}: ${isRecord(result) ? (result.reason ?? 'port returned ok:false') : 'port returned no result'}`
        ]
      }
    }
    return { ok: true, value: result }
  } catch (error) {
    return {
      ok: false,
      code: 'incomplete-inventory',
      details: [`${name}: ${error?.message ?? String(error)}`]
    }
  }
}

/** An async adapter result is never treated as success unless it is exactly {ok:true,...}. */
export async function callAdapter(adapter, method, args) {
  try {
    const result = await adapter[method](args)
    if (!isRecord(result) || result.ok !== true) {
      return {
        ok: false,
        code: 'adapter-failed',
        details: [
          `${method}: ${isRecord(result) ? `${result.reason ?? 'adapter returned ok:false'}${result.detail ? `: ${result.detail}` : ''}` : 'adapter returned no result'}`
        ]
      }
    }
    return { ok: true, value: result }
  } catch (error) {
    return {
      ok: false,
      code: 'adapter-failed',
      details: [`${method}: ${error?.message ?? String(error)}`]
    }
  }
}

export function refuse(state, code, details, at) {
  return {
    ...state,
    result: 'refused',
    refusal: { code, details, hard: isHardRefusal(code), at },
    updatedAt: at
  }
}

export function fail(state, code, details, at) {
  return { ...state, result: 'failed', refusal: { code, details, hard: false, at }, updatedAt: at }
}

export function settled(state, actions) {
  return { state, outcome: { ok: false, ...state.refusal }, actions }
}
export function matchesRecoveryConfirmation({ current, confirmation, differencesHash }) {
  return (
    isRecord(confirmation) &&
    confirmation.explicit === true &&
    confirmation.snapshotId === current.recoveryPoint.id &&
    confirmation.targetId === current.targetId &&
    confirmation.targetVersion === current.target?.version &&
    confirmation.differencesHash === differencesHash &&
    confirmation.sealId === current.seal?.id &&
    typeof confirmation.acknowledgedAt === 'string' &&
    matchesConfirmationToken({
      token: confirmation.token,
      targetId: current.targetId,
      operationId: current.operationId,
      acknowledgedAt: confirmation.acknowledgedAt
    })
  )
}
export function confirmationRequired({
  current,
  seal,
  compatibility,
  differencesHash,
  differences,
  actions
}) {
  current = {
    ...current,
    step: 'confirmation',
    seal: seal.value.seal,
    confirmation: {
      required: true,
      explicit: true,
      snapshotId: current.recoveryPoint.id,
      targetId: current.targetId,
      targetVersion: current.target?.version,
      differencesHash,
      differences,
      newestRecordAt: compatibility.value.newestRecordAt ?? seal.value.newestRecordAt ?? null,
      sealId: seal.value.seal.id,
      reason: compatibility.value.reason ?? null
    }
  }
  return {
    state: current,
    outcome: {
      ok: false,
      code: 'confirmation-required',
      details: ['Explicit confirmation is required to restore the paired old snapshot.'],
      hard: false,
      confirmation: current.confirmation
    },
    actions
  }
}
