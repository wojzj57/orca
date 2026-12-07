import type {
  CnbLoginEvent,
  CnbReadRepositoryResult,
  CnbRepositorySession
} from '../../../shared/cnb/contracts/cnb-cli-contract'
import type { CnbSourceProject } from '../../../shared/cnb/identity/cnb-source-project'
import { runCnbCommand } from '../execution/cnb-command-runtime'
import { runCnbLogin } from '../execution/cnb-login-runtime'
import {
  CnbOrchestratorError,
  locationKey,
  outcomeToError,
  resolveProjectForCommand,
  resolveProjectForSession,
  revalidateProject,
  verifiedIdentity,
  type CnbOrchestratorDeps
} from './cnb-orchestrator-support'

const activeLogins = new Map<string, AbortController>()

function assertActive(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new CnbOrchestratorError('cnb_cancelled')
  }
}

/** Each request observes the CLI's current login state on the project's actual runtime. */
export class CnbSessionOrchestrator {
  constructor(
    private readonly deps: CnbOrchestratorDeps,
    private readonly runLogin: typeof runCnbLogin = runCnbLogin
  ) {}

  async login(
    project: CnbSourceProject,
    emit: (event: CnbLoginEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    assertActive(signal)
    const snapshot = await resolveProjectForCommand(this.deps, project, signal)
    const key = locationKey(snapshot.location)
    if (activeLogins.has(key)) {
      throw new CnbOrchestratorError('cnb_login_in_progress')
    }
    const stop = new AbortController()
    activeLogins.set(key, stop)
    const abort = (): void => stop.abort()
    const probe = async (): Promise<CnbRepositorySession> => {
      const session = await this.getRepositorySession({ project, force: true }, stop.signal)
      await revalidateProject(this.deps, project, snapshot, stop.signal)
      assertActive(stop.signal)
      if (!session || locationKey(session.location) !== key) {
        throw new CnbOrchestratorError('cnb_project_changed')
      }
      return session
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      assertActive(signal)
      const identity = await verifiedIdentity(this.deps, snapshot.location)
      await revalidateProject(this.deps, project, snapshot, stop.signal)
      assertActive(stop.signal)
      const current = await probe()
      if (current.authentication.state === 'signed-in') {
        emit({ kind: 'complete', session: current })
        return
      }
      if (current.authentication.code !== 'cnb_login_required') {
        throw new CnbOrchestratorError(current.authentication.code)
      }
      const outcome = await this.runLogin({
        identity,
        signal: stop.signal,
        onAuthorizationUrl: (url) => {
          if (!stop.signal.aborted) {
            emit({ kind: 'authorization', url })
          }
        }
      })
      await revalidateProject(this.deps, project, snapshot, stop.signal)
      assertActive(stop.signal)
      outcomeToError(outcome)
      const session = await probe()
      if (session.authentication.state === 'unavailable') {
        throw new CnbOrchestratorError(session.authentication.code)
      }
      emit({ kind: 'complete', session })
    } finally {
      signal?.removeEventListener('abort', abort)
      if (activeLogins.get(key) === stop) {
        activeLogins.delete(key)
      }
    }
  }

  async getRepositorySession(
    params: { project: CnbSourceProject; force?: boolean },
    signal?: AbortSignal
  ): Promise<CnbRepositorySession | null> {
    const force = params.force ?? false
    const snapshot = await resolveProjectForSession(this.deps, params.project, signal, force)
    if (!snapshot) {
      return null
    }
    assertActive(signal)
    let identity
    try {
      identity = await verifiedIdentity(this.deps, snapshot.location)
    } catch (error) {
      if (!(error instanceof CnbOrchestratorError)) {
        throw error
      }
      await revalidateProject(this.deps, params.project, snapshot, signal, force)
      assertActive(signal)
      return {
        location: snapshot.location,
        authentication: { state: 'unavailable', code: error.code }
      }
    }
    await revalidateProject(this.deps, params.project, snapshot, signal, force)
    assertActive(signal)
    const run = this.deps.runCommand ?? runCnbCommand
    const result = await run<{ userId: string; username: string }>({
      operation: 'read-user-profile',
      params: {},
      identity,
      location: snapshot.location,
      signal
    })
    await revalidateProject(this.deps, params.project, snapshot, signal, force)
    assertActive(signal)
    return {
      location: snapshot.location,
      authentication: result.ok
        ? { state: 'signed-in', user: result.value }
        : { state: 'unavailable', code: result.code }
    }
  }

  async readRepository(
    params: { project: CnbSourceProject },
    signal?: AbortSignal
  ): Promise<CnbReadRepositoryResult> {
    const snapshot = await resolveProjectForCommand(this.deps, params.project, signal)
    assertActive(signal)
    const identity = await verifiedIdentity(this.deps, snapshot.location)
    await revalidateProject(this.deps, params.project, snapshot, signal)
    assertActive(signal)
    const run = this.deps.runCommand ?? runCnbCommand
    const outcome = await run<{ repositoryId: string }>({
      operation: 'read-repository-metadata',
      params: { repository: snapshot.repository },
      identity,
      location: snapshot.location,
      signal
    })
    await revalidateProject(this.deps, params.project, snapshot, signal)
    assertActive(signal)
    const result = outcomeToError(outcome)
    if (!result.repositoryId) {
      throw new CnbOrchestratorError('cnb_format_error')
    }
    return { repository: snapshot.repository, repositoryId: result.repositoryId }
  }
}
