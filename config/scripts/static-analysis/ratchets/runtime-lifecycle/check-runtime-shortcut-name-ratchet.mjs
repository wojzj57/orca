import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  readChangedSources,
  resolveComparisonBase,
  runGit
} from '../../../git/pr-diff-base/changed-sources.mjs'

// `runtime.<name>` is a shortcut to `runtime.parts.<part>.<name>` that hides which part does the work. The
// `*_API` lists hold the shortcuts still offered. Counted against the change's base, so there is no list to update.

const isRuntimeSource = (file) =>
  file.startsWith('src/main/runtime/') && file.endsWith('.ts') && !file.endsWith('.test.ts')
const API_LIST = /\bconst \w+_API\b[^=]*=\s*([[{][\s\S]*?[\]}]) as const/g
const RELEASE_SUBJECT = /^release: v\d+\.\d+\.\d+$/

function shortcutNames(source) {
  return [...(source ?? '').matchAll(API_LIST)].flatMap(([, list]) =>
    [...list.matchAll(/'(\w+)'/g)].map(([, name]) => name)
  )
}

/** A release sync merges upstream's release commit as a second parent; its API lists are upstream content. */
function upstreamReleaseSource(root) {
  // CI checks out the PR merge ref: its first-parent chain follows base main, so the release
  // merge sits on the PR-head side. Search every reachable merge's second parent instead.
  for (const line of runGit(root, ['log', '--merges', '--format=%H %P', 'HEAD']).split('\n')) {
    const [, , source] = line.split(' ')
    if (!source) {
      continue
    }
    let subject
    try {
      subject = runGit(root, ['show', '-s', '--format=%s', source]).trim()
    } catch {
      return null
    }
    if (RELEASE_SUBJECT.test(subject)) {
      return source
    }
  }
  return null
}

export function main(root = process.cwd()) {
  const base = upstreamReleaseSource(root) ?? resolveComparisonBase(root)
  const changes = readChangedSources(root, base, isRuntimeSource)
  const before = changes.flatMap(({ baseSource }) => shortcutNames(baseSource))
  const after = changes.flatMap(({ source }) => shortcutNames(source))
  const growth = after.length - before.length
  if (growth <= 0) {
    console.log(`runtime-shortcut-name OK — this change removes ${-growth} runtime shortcut names.`)
    return 0
  }
  const added = after.filter((name) => !before.includes(name))
  console.error(`::error::The number of runtime shortcut names grew by ${growth}. New names: ${added.join(', ')}
Leave them out of the *_API list. Call the part, runtime.parts.<part>.<name>, or give a function that needs
one or two members that part's contract instead of the whole runtime.`)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main())
}
