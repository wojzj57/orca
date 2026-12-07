import type { Repo } from '../../../shared/repository/repo-types'
import type { WorkspaceLinkedItem } from '../../../shared/worktree/types'
import { StoredGongfengReviewSchema } from '../../../shared/gongfeng/gongfeng-review-binding-schema'
import { gongfengReviewLink } from '../../../shared/gongfeng/gongfeng-review-binding'
import { parseGongfengRemote } from '../../../shared/gongfeng/gongfeng-remote'

export function assertGongfengReviewCreateBinding(
  repo: Pick<Repo, 'id' | 'gitRemoteIdentity'>,
  value: unknown,
  item: WorkspaceLinkedItem | null | undefined
): void {
  if (value === undefined || value === null) {
    return
  }
  const parsed = StoredGongfengReviewSchema.safeParse(value)
  if (!parsed.success) {
    throw new Error('The Gongfeng review binding is invalid.')
  }
  const link = parsed.data
  if (typeof link === 'number') {
    return
  }
  const route = item?.url ? gongfengReviewLink(item.url) : null
  if (
    !link.projectId ||
    !link.globalId ||
    item?.provider !== 'gongfeng' ||
    item.type !== 'mr' ||
    item.number !== link.iid ||
    (item.repoId && item.repoId !== repo.id) ||
    route?.iid !== link.iid ||
    route?.projectPath !== link.projectPath ||
    parseGongfengRemote(repo.gitRemoteIdentity?.remoteUrl ?? '') !== link.projectPath
  ) {
    throw new Error('The Gongfeng review does not belong to this project.')
  }
}
