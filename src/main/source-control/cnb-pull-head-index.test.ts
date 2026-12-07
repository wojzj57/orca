import { expect, it } from 'vitest'
import { uniqueCnbPullHeadRef } from './cnb-pull-head-index'

const head = '98972747df5828d4257c1ceeb11b8ed9f54eb835'
const otherHead = 'a'.repeat(40)

it('accepts only a unique canonical pull head reference for a commit', () => {
  const ref = `${head}\trefs/pull/776/head\r\n`
  expect(uniqueCnbPullHeadRef(`${otherHead}\trefs/pull/1/head\r\n${ref}`, head)).toBe('776')
  expect(uniqueCnbPullHeadRef(`${ref}${head}\trefs/pull/777/head\n`, head)).toBeNull()
  expect(uniqueCnbPullHeadRef(`${ref}${head}\trefs/pull/0777/head\n`, head)).toBeNull()
  expect(uniqueCnbPullHeadRef(`${ref}${head}\trefs/heads/main\n`, head)).toBeNull()
})
