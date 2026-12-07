import { useLayoutEffect, useState } from 'react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { GongfengAccountScopeParams } from '../../../../../shared/rpc-contract/source-control/gongfeng-params'
import { IntegrationsPane } from '../../settings/integrations/IntegrationsPane'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../../settings/host-scope/settings-host-scope'

export const noProject = defineFixture({
  width: 1365,
  store: {
    repos: [],
    activeRepoId: null,
    activeWorktreeId: null
  },
  render: () => <NoProjectIntegrations />
})

function NoProjectIntegrations(): React.JSX.Element | null {
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    const { call } = window.api.runtime
    window.api.runtime.call = async (request) => {
      if (request.method !== 'gongfeng.accountScope') {
        return call(request)
      }
      const { scope } = GongfengAccountScopeParams.parse(request.params)
      if (!scope) {
        return call(request)
      }
      const result =
        scope.kind === 'wsl' && scope.distro === 'Debian'
          ? { ok: false, error: 'signed-out', scope }
          : {
              ok: true,
              value: {
                scope,
                status: {
                  version: '0.5.0',
                  username: scope.kind === 'native' ? 'demo-desktop' : 'demo-guest',
                  accountId: scope.kind === 'native' ? 1 : 2,
                  osUser: scope.kind === 'native' ? 'desktop-user' : 'ubuntu-user'
                }
              }
            }
      return { id: 'fixture', ok: true, result, _meta: { runtimeId: 'fixture-runtime' } }
    }
    setReady(true)
    return () => {
      window.api.runtime.call = call
    }
  }, [])
  return ready ? (
    <main className="settings-view-shell mx-auto max-w-[720px]">
      <IntegrationsPane hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
    </main>
  ) : null
}
