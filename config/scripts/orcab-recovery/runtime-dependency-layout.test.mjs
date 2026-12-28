import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { readPackage } = require('../../packaged-runtime-node-modules.cjs')
const { forkWindowsRuntimeResources } = require('./runtime-dependency-layout.cjs')

it('retains the two locked dependencies at the paths their callers resolve', () => {
  const app = readPackage('tweetnacl')
  const parent = readPackage('bcrypt-pbkdf', readPackage('ssh2').packageDir)
  const transitive = readPackage('tweetnacl', parent.packageDir)
  const path = (name) => join('node_modules', name)
  const root = path('tweetnacl')
  const owner = path('bcrypt-pbkdf')
  const nested = join(owner, root)
  const row = (info) => ({ from: info.packageDir, to: path(info.name) })
  const versions = (resources) => {
    const map = new Map(resources.map((entry) => [entry.to, entry.from]))
    const version = (target) =>
      JSON.parse(readFileSync(join(map.get(target) ?? map.get(root), 'package.json'), 'utf8'))
        .version
    return [version(root), version(nested)]
  }
  for (const [first, old] of [
    [transitive, ['0.14.5', '0.14.5']],
    [app, ['1.0.3', '1.0.3']]
  ]) {
    const flat = [row(parent), row(first)]
    expect(versions(flat)).toEqual(old)
    for (const ordering of [flat, flat.toReversed()]) {
      const fixed = forkWindowsRuntimeResources(ordering, readPackage)
      expect(fixed).toHaveLength(3)
      expect(versions(fixed)).toEqual(['1.0.3', '0.14.5'])
      expect(forkWindowsRuntimeResources(fixed, readPackage)).toEqual(fixed)
      expect(() =>
        forkWindowsRuntimeResources(
          [...ordering, { to: nested, from: app.packageDir }],
          readPackage
        )
      ).toThrow()
    }
    expect(versions(flat)).toEqual(old)
  }
})
