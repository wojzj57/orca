import type { PreloadApi } from '../../../../../preload/api-types'
import { callRuntimeResult } from '../../runtime/client/web-runtime-calls'

type Resolve = NonNullable<PreloadApi['worktrees']>['resolveForgeReviewBase']
type Result = Awaited<ReturnType<Resolve>>

export const resolveWebForgeReviewBase: Resolve = ({
  repoId,
  provider,
  reviewNumber,
  sourceBranch,
  sourceCloneUrl,
  sourceSha,
  targetBranch,
  wakeWslDistro
}) =>
  callRuntimeResult<Result>('worktree.resolveForgeReviewBase', {
    repo: repoId,
    provider,
    reviewNumber,
    sourceBranch,
    sourceCloneUrl,
    sourceSha,
    targetBranch,
    ...(wakeWslDistro ? { wakeWslDistro } : {})
  })
