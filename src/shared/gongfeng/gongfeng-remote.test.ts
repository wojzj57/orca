import { expect, it } from 'vitest'
import { isGongfengRemote, parseGongfengRemote } from './gongfeng-remote'

it('derives the complete project path only from a supported git.woa.com authority', () => {
  for (const url of [
    'https://git.woa.com/team/platform/engine.git',
    'ssh://git@git.woa.com:22/team/platform/engine.git',
    'git+ssh://git@git.woa.com/team/platform/engine.git',
    'git@git.woa.com:team/platform/engine.git'
  ]) {
    expect(parseGongfengRemote(url)).toBe('team/platform/engine')
  }
  for (const url of [
    'https://git.woa.com.example/team/engine.git',
    'https://user:password@git.woa.com/team/engine.git',
    'ssh://git@git.woa.com:2222/team/engine',
    'https://git.woa.com/team/%2e%2e/engine.git',
    'https://git.woa.com/team/../engine',
    'https://git.woa.com/team/engine?project=elsewhere'
  ]) {
    expect(parseGongfengRemote(url)).toBeNull()
  }
})

it('reserves unsupported Gongfeng remotes for their owner without accepting their project path', () => {
  const url = 'ssh://git@git.woa.com:2222/team/engine'
  expect(isGongfengRemote(url)).toBe(true)
  expect(parseGongfengRemote(url)).toBeNull()
  expect(isGongfengRemote('https://git.woa.com.example/team/engine')).toBe(false)
})
