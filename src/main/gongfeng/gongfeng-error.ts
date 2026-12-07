import type { GongfengErrorCode, GongfengResult } from '../../shared/gongfeng/gongfeng-contracts'

export class GongfengError extends Error {
  constructor(readonly code: GongfengErrorCode) {
    super(code)
    this.name = 'GongfengError'
  }
}

export class GongfengBeforeCreateError extends GongfengError {
  override name = 'GongfengBeforeCreateError'
}

export class GongfengCommandNotStartedError extends GongfengError {
  override name = 'GongfengCommandNotStartedError'
}

export async function gongfengResult<T>(read: () => Promise<T>): Promise<GongfengResult<T>> {
  try {
    const value = await read()
    return Buffer.byteLength(JSON.stringify(value)) <= 768 * 1024
      ? { ok: true, value }
      : { ok: false, error: 'limit' }
  } catch (error) {
    return { ok: false, error: error instanceof GongfengError ? error.code : 'unavailable' }
  }
}

export function classifyGongfengFailure(message: string): GongfengError {
  if (/\b403\b|forbidden|access denied/i.test(message)) {
    return new GongfengError('forbidden')
  }
  if (
    /\b401\b|unauthenticated|unauthorized|gongfeng auth login|token.*(?:required|missing|not (?:set|found))|\u672a(?:\u914d\u7f6e|\u767b\u5f55)|\u7f3a\u5c11.*token/i.test(
      message
    )
  ) {
    return new GongfengError('signed-out')
  }
  if (/\b404\b/i.test(message)) {
    return new GongfengError('not-found')
  }
  if (/timed? out|deadline exceeded|timeout/i.test(message)) {
    return new GongfengError('timeout')
  }
  if (/dial tcp|connection|no such host|tls|network|unexpected EOF/i.test(message)) {
    return new GongfengError('network')
  }
  if (/not found/i.test(message)) {
    return new GongfengError('not-found')
  }
  if (/unknown (?:flag|command)|flag provided but not defined/i.test(message)) {
    return new GongfengError('cli-incompatible')
  }
  return new GongfengError('unavailable')
}
