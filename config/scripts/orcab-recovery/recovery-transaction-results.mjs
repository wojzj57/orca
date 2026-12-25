// Internal helpers for the recovery transaction. A refused or unknown result is always a stop.

import { createHash } from 'node:crypto'
import { isHardRefusal } from './recovery-engine.mjs'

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
