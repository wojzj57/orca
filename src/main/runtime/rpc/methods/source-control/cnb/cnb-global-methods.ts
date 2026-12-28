import { defineMethod, defineStreamingMethod, InvalidArgumentError } from '../../../core'
import type { RpcContext } from '../../../core'
import {
  CnbGetScopeStatus,
  CnbLoginScope
} from '../../../../../../shared/rpc-contract/cnb/cnb-global-params'
import {
  cnbAccountEnvironmentId,
  cnbAccountScopeForTarget,
  type CnbAccountLocation,
  type CnbAccountScope,
  type CnbScopeLoginEvent
} from '../../../../../../shared/cnb/contracts/cnb-global-account'
import {
  readCnbScopeStatus,
  runCnbScopeLogin
} from '../../../../../cnb/execution/cnb-scope-runtime'

/**
 * Scope reads without a project. The endpoint alone resolves the location and OS user; the
 * renderer supplies no path or identity. A paired runtime answers for the two paired scope kinds.
 */
function scopeForLocation(location: CnbAccountLocation, paired: boolean): CnbAccountScope {
  const environmentId = cnbAccountEnvironmentId(location)
  if (paired !== Boolean(environmentId)) {
    throw new InvalidArgumentError('CNB scope belongs to another runtime')
  }
  const scope = cnbAccountScopeForTarget(
    environmentId ? { kind: 'environment', environmentId } : { kind: 'local' },
    location
  )
  if (!scope) {
    throw new InvalidArgumentError('Invalid CNB account scope')
  }
  return scope
}

function assertInteractiveCaller(
  context: RpcContext
): asserts context is RpcContext & { signal: AbortSignal } {
  const caller = context.caller
  if (caller?.kind !== 'desktop' && !(caller?.kind === 'paired-device' && caller.agent !== true)) {
    throw new InvalidArgumentError('CNB sign-in requires an interactive Orca client')
  }
  if (!context.signal) {
    throw new InvalidArgumentError('CNB sign-in requires a cancellable stream')
  }
}

export const CNB_GLOBAL_METHODS = [
  defineMethod({
    name: 'cnb.getScopeStatus',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CnbGetScopeStatus,
    handler: (params, context) => {
      const paired = context.callerScope?.kind === 'runtime-paired'
      const scope = scopeForLocation(params.location, paired)
      return readCnbScopeStatus({
        scope,
        endpointIsEnvironment: paired,
        signal: context.signal,
        force: params.force,
        // Native desktop hits are served by the renderer. Guests must resolve their UID here.
        cacheConnectionId:
          params.location.kind === 'native' ? undefined : paired ? context.connectionId : 'local'
      })
    }
  }),
  defineStreamingMethod({
    name: 'cnb.loginScope',
    permission: 'accounts-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: CnbLoginScope,
    handler: async ({ location }, context, emit) => {
      assertInteractiveCaller(context)
      const signal = context.signal
      const paired = context.callerScope?.kind === 'runtime-paired'
      const scope = scopeForLocation(location, paired)
      const emitWhileConnected = (event: CnbScopeLoginEvent): void => {
        if (!signal.aborted) {
          emit(event)
        }
      }
      emitWhileConnected({ kind: 'started' })
      await runCnbScopeLogin({
        scope,
        endpointIsEnvironment: paired,
        emit: emitWhileConnected,
        signal
      })
    }
  })
]
