import { GongfengError } from './gongfeng-error'
import { fullSha, pageRows, record } from './gongfeng-response'

type Cli = { json(project: string | number | null, args: string[]): Promise<unknown> }

export function gongfengMrCommitTip(rows: unknown[]): string {
  const commits = new Set<string>()
  const parents = new Set<string>()
  for (const value of rows) {
    const row = record(value)
    const sha = fullSha(row.id)
    if (!sha || !Array.isArray(row.parent_ids)) {
      throw new GongfengError('invalid-response')
    }
    commits.add(sha)
    for (const parent of row.parent_ids) {
      const parentSha = fullSha(parent)
      if (!parentSha) {
        throw new GongfengError('invalid-response')
      }
      parents.add(parentSha)
    }
  }
  const tips = [...commits].filter((sha) => !parents.has(sha))
  if (tips.length !== 1) {
    throw new GongfengError('invalid-response')
  }
  return tips[0]
}

export async function readGongfengMrCommitTip(
  cli: Cli,
  projectId: number,
  globalId: number
): Promise<string> {
  const commits: unknown[] = []
  for (let page = 1; page <= 4; page++) {
    const rows = pageRows(
      await cli.json(projectId, [
        'mr',
        'commits',
        String(globalId),
        '--page',
        String(page),
        '--per-page',
        '100'
      ]),
      100
    )
    commits.push(...rows)
    if (rows.length < 100) {
      return gongfengMrCommitTip(commits)
    }
  }
  throw new GongfengError('limit')
}
