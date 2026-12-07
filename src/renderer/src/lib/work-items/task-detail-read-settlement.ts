export type TaskDetailReadSettlement<T> =
  | { status: 'accepted'; data: T }
  | { status: 'failed'; error: unknown }
  | { status: 'superseded'; reason: 'replaced' | 'invalidated' }

export async function settleTaskDetailRead<T>(
  pending: Promise<T>,
  options: {
    ownsRequest: () => boolean
    isCurrent: () => boolean
    accepts?: (read: { data: T } | { error: unknown }) => boolean
  }
): Promise<TaskDetailReadSettlement<T>> {
  const read = await pending.then(
    (data) => ({ data }) as const,
    (error: unknown) => ({ error }) as const
  )
  if (!options.ownsRequest()) {
    return { status: 'superseded', reason: 'replaced' }
  }
  if (!options.isCurrent()) {
    return { status: 'superseded', reason: 'invalidated' }
  }
  try {
    if (options.accepts?.(read) === false) {
      return { status: 'superseded', reason: 'invalidated' }
    }
  } catch (error) {
    return { status: 'failed', error }
  }
  if (!options.ownsRequest()) {
    return { status: 'superseded', reason: 'replaced' }
  }
  if (!options.isCurrent()) {
    return { status: 'superseded', reason: 'invalidated' }
  }
  return 'error' in read
    ? { status: 'failed', error: read.error }
    : { status: 'accepted', data: read.data }
}
