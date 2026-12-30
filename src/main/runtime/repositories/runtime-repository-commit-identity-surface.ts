import type { RuntimeRepositoryCommitIdentity } from './runtime-repository-commit-identity'

/** The fork's commit-identity command installed on the runtime service. */
export type RuntimeRepositoryCommitIdentitySurface = {
  repositoryCommitIdentity: RuntimeRepositoryCommitIdentity
}
