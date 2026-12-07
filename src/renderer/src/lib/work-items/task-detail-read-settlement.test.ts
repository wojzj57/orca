import { describe, expect, it } from 'vitest'
import { settleTaskDetailRead } from './task-detail-read-settlement'

describe('task detail read settlement', () => {
  it('accepts the newest read and rejects an older response for the same item', async () => {
    let finishOlder!: (value: string) => void
    let finishNewer!: (value: string) => void
    const older = new Promise<string>((resolve) => {
      finishOlder = resolve
    })
    const newer = new Promise<string>((resolve) => {
      finishNewer = resolve
    })
    let pending = older
    const oldResult = settleTaskDetailRead(older, {
      ownsRequest: () => pending === older,
      isCurrent: () => true
    })
    pending = newer
    const newResult = settleTaskDetailRead(newer, {
      ownsRequest: () => pending === newer,
      isCurrent: () => true
    })

    finishNewer('current detail')
    finishOlder('stale detail')

    expect(await newResult).toEqual({ status: 'accepted', data: 'current detail' })
    expect(await oldResult).toEqual({ status: 'superseded', reason: 'replaced' })
  })

  it('rejects an aborted scope before publishing its result', async () => {
    let finish!: (value: string) => void
    const pending = new Promise<string>((resolve) => {
      finish = resolve
    })
    let current = true
    const result = settleTaskDetailRead(pending, {
      ownsRequest: () => true,
      isCurrent: () => current
    })
    current = false
    finish('stale detail')

    expect(await result).toEqual({ status: 'superseded', reason: 'invalidated' })
  })
})
