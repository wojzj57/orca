import type { CnbScopeStatus } from './cnb-global-account'

type Entry =
  | { status: CnbScopeStatus; expiresAt: number }
  | { pending: Promise<CnbScopeStatus>; forced: boolean }

export class CnbScopeStatusCache {
  private readonly entries = new Map<string, Entry>()

  peek(key: string): CnbScopeStatus | undefined {
    const entry = this.entries.get(key)
    return entry && 'status' in entry && entry.expiresAt > performance.now()
      ? entry.status
      : undefined
  }

  remember(key: string, status: CnbScopeStatus): void {
    this.entries.delete(key)
    const ttl =
      status.state === 'signed-in'
        ? 60_000
        : status.state === 'signed-out' ||
            status.state === 'cli-missing' ||
            status.state === 'cli-incompatible'
          ? 15_000
          : 0
    if (ttl) {
      this.entries.set(key, { status, expiresAt: performance.now() + ttl })
      for (const [oldKey, entry] of this.entries) {
        if (this.entries.size <= 64) {
          break
        }
        if ('status' in entry) {
          this.entries.delete(oldKey)
        }
      }
    }
  }

  read(key: string, force: boolean, probe: () => Promise<CnbScopeStatus>): Promise<CnbScopeStatus> {
    const entry = this.entries.get(key)
    if (entry && 'pending' in entry && (!force || entry.forced)) {
      return entry.pending
    }
    const cached = force ? undefined : this.peek(key)
    if (cached) {
      return Promise.resolve(cached)
    }
    const pending = Promise.resolve()
      .then(probe)
      .then(
        (status) => {
          if (this.entries.get(key) !== request) {
            throw new Error('CNB account check superseded')
          }
          this.remember(key, status)
          return status
        },
        (error: unknown) => {
          if (this.entries.get(key) === request) {
            this.entries.delete(key)
          }
          throw error
        }
      )
    const request = { pending, forced: force }
    this.entries.set(key, request)
    return pending
  }

  invalidate(prefix: string): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key)
      }
    }
  }
}
