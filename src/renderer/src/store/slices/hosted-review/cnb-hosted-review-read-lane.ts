import type { HostedReviewInfo } from '../../../../../shared/source-control/hosted-review/hosted-review-contracts'

type ReviewRead = Promise<HostedReviewInfo | null>
type CnbReviewReadLane = { foreground?: ReviewRead; background?: ReviewRead }

const lanes = new Map<string, CnbReviewReadLane>()

export function scheduleCnbHostedReviewRead(
  key: string,
  foreground: boolean,
  read: () => ReviewRead
): ReviewRead {
  const lane = lanes.get(key) ?? {}
  if (!foreground && (lane.foreground || lane.background)) {
    return Promise.resolve(null)
  }

  // A reopened panel gets its own read after the earlier one settles, even at the same CLI location.
  const kind = foreground ? 'foreground' : 'background'
  const preceding = lane[kind] ?? Promise.resolve(null)
  const pending = preceding.then(read, read)
  lane[kind] = pending
  lanes.set(key, lane)
  const finish = () => {
    if (lane[kind] === pending) {
      delete lane[kind]
    }
    if (!lane.foreground && !lane.background) {
      lanes.delete(key)
    }
  }
  void pending.then(finish, finish)
  return pending
}
