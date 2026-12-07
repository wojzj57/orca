import type {
  CnbAccountIdentity,
  CnbAccountScope,
  CnbScopeStatus
} from '../../../shared/cnb/contracts/cnb-global-account'
import { CnbScopeStatusCache } from '../../../shared/cnb/contracts/cnb-scope-status-cache'

const cache = new CnbScopeStatusCache()

function identityPrefix(identity: CnbAccountIdentity): string {
  return `${JSON.stringify([identity.platform, identity.uid, identity.username])}:`
}

export function readCachedCnbScopeStatus(
  scope: CnbAccountScope,
  identity: CnbAccountIdentity,
  connectionId: string,
  force: boolean,
  probe: (signal: AbortSignal) => Promise<CnbScopeStatus>
): Promise<CnbScopeStatus> {
  const key = identityPrefix(identity) + JSON.stringify([connectionId, scope.location])
  // The caller resolves the guest UID first. Leaving one view need not cancel a shared probe.
  return cache.read(key, force, () => probe(AbortSignal.timeout(30_000)))
}

export function invalidateCnbScopeStatus(identity: CnbAccountIdentity): void {
  cache.invalidate(identityPrefix(identity))
}
