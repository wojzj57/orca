import { readManifest, verifyRecoveryPointCopy } from './recovery-manifest'
import type { RestartCheckInput, RestartCheckOk } from './types'

/** Post-startup business checks only; never demands byte equality with the writable database. */
export async function verifyAfterRestart(input: RestartCheckInput): Promise<RestartCheckOk> {
  const checks: { name: string; passed: boolean; detail: string }[] = []
  const manifest = await readManifest(input.fs, input.recoveryPoint.manifestPath)
  checks.push({
    name: 'recovery-point-manifest',
    passed: manifest !== null && manifest.id === input.recoveryPoint.id,
    detail: 'Manifest identity and layout'
  })
  const copyProblem = manifest
    ? await verifyRecoveryPointCopy(input.fs, input.recoveryRoot, manifest)
    : 'manifest unreadable'
  checks.push({
    name: 'verified-copy',
    passed: copyProblem === null,
    detail: copyProblem ?? 'Published copy checksums'
  })
  for (const check of input.businessChecks) {
    checks.push({ name: check.name, passed: check.passed, detail: 'Post-startup business check' })
  }
  const allPassed = checks.every((check) => check.passed)
  return {
    verdict: allPassed ? 'consistent' : 'inconsistent',
    checks,
    disposition: {
      handle: input.suspension,
      outcome: allPassed ? 'complete' : 'fail',
      release: allPassed ? 'explicit' : 'none'
    }
  }
}
