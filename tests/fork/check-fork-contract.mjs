// Fails when an upstream sync drops a protected fork customization.
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const here = import.meta.dirname
const root = resolve(here, '../..')
const manifest = JSON.parse(readFileSync(join(here, 'fork-contract.json'), 'utf8'))

const MINIMUM_ANCHORS = 85

const problems = []
if (manifest.schemaVersion !== 1) {
  problems.push(`unsupported schemaVersion ${manifest.schemaVersion}`)
}
if (manifest.repository !== 'wojzj57/orca') {
  problems.push('contract targets the wrong repository')
}
if (manifest.upstream !== 'stablyai/orca') {
  problems.push('contract names the wrong upstream')
}

const seen = new Set()
for (const group of manifest.groups ?? []) {
  if (!group.id || !group.capability || !group.acceptance) {
    problems.push(`group missing id/capability/acceptance: ${JSON.stringify(group)}`)
  }
  if (!Array.isArray(group.anchors) || group.anchors.length === 0) {
    problems.push(`group ${group.id} has no anchors`)
    continue
  }
  for (const anchor of group.anchors) {
    const key = `${group.id}:${anchor.path}`
    if (seen.has(key)) {
      problems.push(`duplicate anchor ${key}`)
    }
    seen.add(key)
    if (!anchor.path || anchor.path.startsWith('/') || anchor.path.includes('..')) {
      problems.push(`unsafe anchor path ${anchor.path}`)
      continue
    }
    const absolute = join(root, anchor.path)
    if (!existsSync(absolute)) {
      problems.push(`${group.id}: missing ${anchor.path} (${group.capability})`)
      continue
    }
    const content = readFileSync(absolute, 'utf8')
    for (const marker of anchor.contains ?? []) {
      if (!content.includes(marker)) {
        problems.push(`${group.id}: ${anchor.path} lost marker ${JSON.stringify(marker)}`)
      }
    }
  }
}

if (seen.size < MINIMUM_ANCHORS) {
  problems.push(`only ${seen.size} anchors checked; expected at least ${MINIMUM_ANCHORS}`)
}

if (problems.length) {
  console.error(`Fork contract failed with ${problems.length} problem(s):`)
  for (const problem of problems) {
    console.error(` - ${problem}`)
  }
  process.exit(1)
}
console.log(
  `Fork contract OK: ${manifest.groups.length} capabilities, ${seen.size} anchors checked`
)
