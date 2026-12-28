import { link } from 'node:fs/promises'
import { join } from 'node:path'
import { isRecord } from './json-record'
import type { RecoveryFs } from './types'

export type StartupAdmission = {
  point: string
  nonce: string
  key: string
  journal: string
  operation: string
}

export function validAdmission(value: unknown): value is StartupAdmission {
  if (
    !isRecord(value) ||
    typeof value.point !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(value.point)
  ) {
    return false
  }
  return (
    [value.nonce, value.key].every((v) => typeof v === 'string' && /^[a-f0-9]{20}$/.test(v)) &&
    [value.journal, value.operation].every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))
  )
}

export function admissionFile(root: string, point: string, key: string) {
  return join(root, 'points', point, `accepted-${key}.json`)
}

// Only the owning parent may publish the verified worker result. A failed worker leaves no authority.
export async function acceptStartupAdmission(
  fs: RecoveryFs,
  root: string,
  ticket: StartupAdmission,
  assertOwner: () => Promise<void>
): Promise<boolean> {
  if (!validAdmission(ticket)) {
    return false
  }
  const directory = join(root, 'points', ticket.point)
  for (const dir of [root, join(root, 'points'), directory]) {
    const stat = await fs.lstat(dir)
    if (!stat?.isDirectory() || stat.isSymbolicLink()) {
      return false
    }
  }
  const prepared = join(directory, `start-${ticket.nonce}.json`)
  const committed = admissionFile(root, ticket.point, ticket.key)
  const matches = async (path: string) => {
    const stat = await fs.lstat(path)
    return (
      stat?.isFile() === true &&
      !stat.isSymbolicLink() &&
      Buffer.from(await fs.readFile(path)).toString('utf8') === JSON.stringify(ticket)
    )
  }
  const bound = async (name: string, expected: string) => {
    const path = join(root, name)
    const stat = await fs.lstat(path)
    if (!stat?.isFile() || stat.isSymbolicLink()) {
      return false
    }
    const value: unknown = JSON.parse(Buffer.from(await fs.readFile(path)).toString('utf8'))
    const bytes = new TextEncoder().encode(JSON.stringify(value))
    return Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex') === expected
  }
  if (
    !(await matches(prepared)) ||
    !(await bound('orcab-operation.json', ticket.operation)) ||
    !(await bound('recovery-state.json', ticket.journal))
  ) {
    return false
  }
  await assertOwner()
  await link(prepared, committed)
  return matches(committed)
}
