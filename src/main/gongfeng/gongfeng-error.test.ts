import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { classifyGongfengFailure } from './gongfeng-error'

it('classifies Chinese signed-out messages without shipping non-ASCII source', () => {
  const source = readFileSync(
    fileURLToPath(new URL('./gongfeng-error.ts', import.meta.url)),
    'utf8'
  )
  expect([...source].every((character) => character.charCodeAt(0) < 0x80)).toBe(true)
  expect(classifyGongfengFailure('未配置 token，请先登录').code).toBe('signed-out')
  expect(classifyGongfengFailure('缺少 token').code).toBe('signed-out')
})
