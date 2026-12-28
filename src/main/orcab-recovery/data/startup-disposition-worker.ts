import { dirname, join } from 'node:path'
import { verifyFirstStart } from './first-start'
import { createRecoveryAdapter } from './index'
import { isMissing, sha256 } from './local-recovery-fs'
import { verifyStartupDisposition } from './release-issuance'
import { readStartupSuspension } from './startup-suspension'
import type { RecoveryFs } from './types'

export async function verifyStartupInWorker(input: {
  userDataPath: string
  orcaHome: string
  recoveryRoot: string
  expectedBuildId: string
}) {
  const { fs } = createRecoveryAdapter()
  const controls = new Map<string, Uint8Array>()
  const absent = new Set<string>()
  let unreadable = false
  // Pin control bytes across nested verifier reads, then detect replacements during the data scan.
  const view: RecoveryFs = {
    ...fs,
    async lstat(path) {
      try {
        const info = await fs.lstat(path)
        if (!info && dirname(path) === input.recoveryRoot) {
          absent.add(path)
        }
        return info
      } catch (error) {
        unreadable = true
        throw error
      }
    },
    async readFile(path) {
      if (dirname(path) !== input.recoveryRoot) {
        return fs.readFile(path).catch((error: unknown) => {
          if (!isMissing(error)) {
            unreadable = true
          }
          throw error
        })
      }
      const cached = controls.get(path)
      if (cached) {
        return cached
      }
      const info = await fs.lstat(path)
      if (!info?.isFile() || info.isSymbolicLink()) {
        throw new Error('Unsafe control file')
      }
      const bytes = await fs.readFile(path)
      controls.set(path, bytes)
      return bytes
    }
  }
  const result = await verifyStartupDisposition({ ...input, fs: view })
  if (!result.ok) {
    const sentinel = await readStartupSuspension(view, input.recoveryRoot)
    return { ...result, declaredSupport: sentinel.declaredSupport }
  }
  if (unreadable) {
    throw new Error('Startup data is unreadable')
  }
  if (result.disposition === 'none') {
    return result
  }
  const admission =
    result.disposition === 'completed' &&
    controls.has(join(input.recoveryRoot, 'recovery-state.json'))
      ? await verifyFirstStart({ ...input, fs: view })
      : true
  if (!admission) {
    return {
      ok: false,
      disposition: 'blocked',
      reason: 'Recovery data changed before first startup.'
    }
  }
  for (const path of absent) {
    if (await fs.lstat(path)) {
      throw new Error('Control file appeared during verification')
    }
  }
  const digests: string[] = []
  for (const [path, bytes] of controls) {
    const info = await fs.lstat(path)
    if (
      !info?.isFile() ||
      info.isSymbolicLink() ||
      !Buffer.from(bytes).equals(await fs.readFile(path))
    ) {
      throw new Error('Control file changed during verification')
    }
    digests.push(sha256(bytes))
  }
  return {
    ...result,
    ...(admission === true ? {} : { admission }),
    digest: sha256(Buffer.from(JSON.stringify(digests)))
  }
}
