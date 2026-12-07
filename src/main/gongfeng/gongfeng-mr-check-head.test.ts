import { expect, it } from 'vitest'
import { gongfengMrCommitTip } from './gongfeng-mr-check-head'

it('selects the unique historical MR tip independent of CLI row order', () => {
  const base = 'a'.repeat(40)
  const head = 'b'.repeat(40)
  expect(
    gongfengMrCommitTip([
      { id: base, parent_ids: [] },
      { id: head, parent_ids: [base] }
    ])
  ).toBe(head)
  expect(() =>
    gongfengMrCommitTip([
      { id: base, parent_ids: [] },
      { id: head, parent_ids: [] }
    ])
  ).toThrow('invalid-response')
})
