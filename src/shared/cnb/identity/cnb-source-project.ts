import type { HostAuthority } from '../../execution-host/host-authority'
import type { RuntimeClientTarget } from '../../remote-runtime/host-catalog/runtime-client-target'
import { LOCAL_EXECUTION_HOST_ID } from '../../execution-host/execution-host'

/** A CNB request is owned by the runtime that holds the project account. */
export type CnbSourceProject = {
  repoId: string
  authority: HostAuthority
}

export function normalizeCnbSourceProject(value: unknown): CnbSourceProject | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const repoId = 'repoId' in value ? value.repoId : undefined
  const authority = 'authority' in value ? value.authority : undefined
  if (typeof repoId !== 'string' || !repoId.trim()) {
    return null
  }
  if (!isHostAuthority(authority)) {
    return null
  }
  return { repoId, authority }
}

function isHostAuthority(value: unknown): value is HostAuthority {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const endpoint = 'endpoint' in value ? value.endpoint : undefined
  const at = 'at' in value ? value.at : undefined
  if (endpoint == null || typeof endpoint !== 'object' || Array.isArray(endpoint)) {
    return false
  }
  const kind = 'kind' in endpoint ? endpoint.kind : undefined
  const environmentId = 'environmentId' in endpoint ? endpoint.environmentId : undefined
  const validEndpoint =
    kind === 'self' ||
    (kind === 'environment' && typeof environmentId === 'string' && environmentId.trim().length > 0)
  return (
    validEndpoint &&
    (at === LOCAL_EXECUTION_HOST_ID || (typeof at === 'string' && /^ssh:.+/.test(at)))
  )
}

/** Persist with the owning runtime's self-referential endpoint and its resolution time. */
export function selfCnbSourceProject(
  repoId: string,
  at: HostAuthority['at'],
  now = Date.now()
): CnbSourceProject & { at: number } {
  return {
    repoId,
    authority: { endpoint: { kind: 'self' }, at },
    at: now
  }
}

/** Client-side projection: name the endpoint in terms of the authenticated transport. */
export function projectCnbSourceProjectEndpoint(
  target: RuntimeClientTarget,
  project: CnbSourceProject
): CnbSourceProject {
  if (target.kind === 'environment') {
    return {
      repoId: project.repoId,
      authority: {
        endpoint: { kind: 'environment', environmentId: target.environmentId },
        at: project.authority.at
      }
    }
  }
  return {
    repoId: project.repoId,
    authority: { endpoint: { kind: 'self' }, at: project.authority.at }
  }
}
