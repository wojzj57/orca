import { dirname, join } from 'node:path'
import { sha256 } from './local-recovery-fs'
import { isRecord } from './json-record'
import { copyPath, entryKey, serialize } from './recovery-manifest'
import { verifySeal } from './sealing'
import type { InventoryEntry, RestoreInput } from './types'

const suffixes = ['', '-wal', '-shm', '-journal']
type Original = { suffix: string; hash: string | null }
type Journal = { key: string; original: Original[]; phase: 'ready' | 'switched'; incoming: string }

function locations(input: RestoreInput, entry: InventoryEntry, target: string) {
  const key = sha256(
    serialize([input.recoveryPoint.id, input.seal?.id, entryKey(entry), entry.sha256])
  )
  const sibling = join(dirname(target), `.orcab-${key.slice(0, 24)}`)
  return {
    key,
    staged: `${sibling}.new.tmp`,
    old: (suffix: string) => `${sibling + suffix}.old.tmp`,
    journal: join(input.recoveryRoot, 'restore-transactions', `${key}.sqlite.json`)
  }
}

async function fileHash(input: RestoreInput, file: string) {
  const info = await input.fs.lstat(file)
  if (!info) {
    return null
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error('Unsafe SQLite family member')
  }
  return sha256(await input.fs.readFile(file))
}

async function load(input: RestoreInput, file: string, key: string): Promise<Journal | null> {
  if (!(await input.fs.lstat(file))) {
    return null
  }
  const record: unknown = JSON.parse(Buffer.from(await input.fs.readFile(file)).toString('utf8'))
  if (
    !isRecord(record) ||
    record.key !== key ||
    !Array.isArray(record.original) ||
    record.original.length !== suffixes.length ||
    typeof record.incoming !== 'string' ||
    (record.phase !== 'ready' && record.phase !== 'switched')
  ) {
    throw new Error('Invalid SQLite switch journal')
  }
  const original = record.original.map((member: unknown, i: number) => {
    if (
      !isRecord(member) ||
      member.suffix !== suffixes[i] ||
      !(member.hash === null || typeof member.hash === 'string')
    ) {
      throw new Error('Invalid SQLite rollback family')
    }
    return { suffix: suffixes[i], hash: member.hash }
  })
  return { key, original, phase: record.phase, incoming: record.incoming }
}

// A journal is durable before the first rename. Recover only files whose exact bytes we own.
export async function undoInterruptedSqlite(
  input: RestoreInput,
  entry: InventoryEntry,
  target: string
) {
  const { fs } = input
  const { key, staged, old, journal } = locations(input, entry, target)
  const saved = await load(input, journal, key)
  if (!saved) {
    return
  }
  if (
    !fs.publish ||
    !input.writersStopped ||
    !input.seal ||
    (await verifySeal(fs, input.recoveryRoot, input.seal))
  ) {
    throw new Error('Cannot recover a switch without a verified seal and quiescence')
  }
  for (const { suffix, hash } of saved.original) {
    const backup = await fileHash(input, old(suffix))
    const live = await fileHash(input, target + suffix)
    if (backup !== null && backup !== hash) {
      throw new Error('Preserved SQLite family changed')
    }
    if (backup === null && live === hash) {
      continue
    }
    if (backup === null && hash !== null) {
      throw new Error('Missing preserved SQLite file')
    }
    if (live !== null && (suffix !== '' || live !== saved.incoming || (await fs.lstat(staged)))) {
      throw new Error('Unexpected writes during SQLite switch')
    }
  }
  if (
    (await fileHash(input, target)) === saved.incoming &&
    ((await fs.lstat(old(''))) || saved.original[0].hash === null)
  ) {
    await fs.publish(target, staged)
  }
  for (const suffix of suffixes.toReversed()) {
    if (await fs.lstat(old(suffix))) {
      await fs.publish(old(suffix), target + suffix)
    }
  }
  for (const member of saved.original) {
    if ((await fileHash(input, target + member.suffix)) !== member.hash) {
      throw new Error('Failed to recover original SQLite family')
    }
  }
  await fs.remove(journal)
}

export async function stageSqlite(input: RestoreInput, entry: InventoryEntry, target: string) {
  const { fs } = input
  if (
    !fs.publish ||
    !fs.verifySqlite ||
    !fs.snapshotSqlite ||
    !input.writersStopped ||
    !input.verifiedCopy ||
    !input.seal ||
    (await verifySeal(fs, input.recoveryRoot, input.seal))
  ) {
    throw new Error('Missing verified seal, writer stop or SQLite adapters')
  }
  const { key, staged, old, journal } = locations(input, entry, target)
  if (await fs.lstat(journal)) {
    throw new Error('An interrupted SQLite switch requires recovery')
  }
  const source = copyPath(input.recoveryRoot, input.recoveryPoint.id, entryKey(entry))
  const original: Original[] = []
  for (const suffix of suffixes) {
    if (await fs.lstat(old(suffix))) {
      throw new Error('Existing rollback family must be preserved')
    }
    original.push({ suffix, hash: await fileHash(input, target + suffix) })
  }
  if (
    !(await fs.lstat(staged)) &&
    (await input.freeSpace.availableBytes(dirname(target))) < entry.size
  ) {
    throw new Error('Insufficient SQLite staging space')
  }
  if (!(await fs.lstat(staged))) {
    const bytes = await fs.readFile(source)
    if (sha256(bytes) !== entry.sha256 || !(await fs.writeNew(staged, bytes))) {
      throw new Error('Could not stage verified SQLite image')
    }
  }
  if (
    (await fileHash(input, staged)) !== entry.sha256 ||
    !(await fs.verifySqlite(source, entry.profileId)) ||
    !(await fs.verifySqlite(staged, entry.profileId)) ||
    (await fileHash(input, source)) !== entry.sha256
  ) {
    throw new Error('SQLite stage verification failed')
  }
  return { key, original, staged, old, journal }
}

export async function switchSqlite(input: RestoreInput, entry: InventoryEntry, target: string) {
  const { fs } = input
  if (!fs.publish) {
    throw new Error('Missing SQLite publication support')
  }
  const { key, original, staged, old, journal } = await stageSqlite(input, entry, target)
  const plan: Journal = { key, original, phase: 'ready', incoming: entry.sha256 }
  if (!(await fs.writeNew(journal, serialize(plan)))) {
    throw new Error('Concurrent SQLite switch')
  }
  try {
    for (const { suffix, hash } of original) {
      if ((await fileHash(input, target + suffix)) !== hash) {
        throw new Error('SQLite family changed before switch')
      }
      if (hash !== null) {
        await fs.publish(target + suffix, old(suffix))
      }
    }
    await fs.publish(staged, target)
    if ((await fileHash(input, target)) !== entry.sha256) {
      throw new Error('SQLite publication failed')
    }
    await fs.replace(journal, serialize({ ...plan, phase: 'switched' }))
  } catch (error) {
    await undoInterruptedSqlite(input, entry, target)
    throw error
  }
}
