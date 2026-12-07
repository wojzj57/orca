import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  CNB_CLI_ARTIFACTS,
  CNB_CLI_VERSION
} from '../../../../shared/cnb/contracts/cnb-cli-contract.ts'
import {
  cnbCliInstallCandidates,
  getCnbCliStatus,
  resolveCnbCliCandidate,
  resolveCnbCliEligibility,
  selectCnbCliCandidatePaths
} from '../cnb-cli-discovery.ts'
import { verifyCnbCliCandidate } from '../cnb-cli-eligibility.ts'

type Check = (label: string, pass: boolean, detail: string) => void

/**
 * Discovery is verified against a controlled home and PATH, so the result never depends on
 * a developer's preinstalled CLI. Supply CNB_SYNTHETIC_OFFICIAL_BINARY to also prove `ready`.
 */
export async function verifyCnbCliDiscovery(directory: string, check: Check): Promise<void> {
  const controlledHome = join(directory, 'home')
  const officialDir = join(controlledHome, '.orca', 'cnb', CNB_CLI_VERSION)
  await mkdir(officialDir, { recursive: true })
  const officialArtifact = CNB_CLI_ARTIFACTS.find(
    (artifact) =>
      artifact.kind === 'binary' &&
      artifact.platform === process.platform &&
      artifact.arch === process.arch
  )
  const officialPath = officialArtifact ? join(officialDir, officialArtifact.artifact) : null
  const damagedDir = join(directory, 'sys-bin')
  await mkdir(damagedDir, { recursive: true })
  const damagedName = process.platform === 'win32' ? 'cnb.EXE' : 'cnb'
  const damagedPath = join(damagedDir, damagedName)
  await writeFile(damagedPath, Buffer.from('not the official binary'))
  const released = process.env.CNB_SYNTHETIC_OFFICIAL_BINARY
  if (officialPath && released) {
    await writeFile(officialPath, await readFile(released))
  }
  const savedPath = process.env.PATH
  const savedHome = process.env.HOME
  const savedUserProfile = process.env.USERPROFILE
  // Only the controlled candidate directory is on PATH: a developer's preinstalled CLI
  // must never decide a verification result.
  process.env.PATH = damagedDir
  process.env.HOME = controlledHome
  process.env.USERPROFILE = controlledHome
  try {
    check(
      'selectCnbCliCandidatePaths keeps a system-level absolute install',
      selectCnbCliCandidatePaths(['/usr/local/bin/cnb', './cnb'], directory).join() ===
        '/usr/local/bin/cnb',
      'pure filter'
    )
    const candidates = await cnbCliInstallCandidates()
    check(
      'discovery finds the damaged PATH candidate',
      candidates.includes(damagedPath),
      `candidates=${JSON.stringify(candidates)}`
    )
    const damageEligibility = await verifyCnbCliCandidate(
      { executablePath: damagedPath },
      process.platform,
      process.arch
    )
    check(
      'damaged candidate is rejected by digest',
      !damageEligibility.ok && damageEligibility.code === 'cnb_cli_hash_mismatch',
      `eligibility=${JSON.stringify(damageEligibility)}`
    )
    const resolved = await resolveCnbCliCandidate({ kind: 'native' })
    const officialVerified = officialPath !== null && Boolean(released)
    check(
      'resolveCnbCliCandidate skips damaged candidate',
      officialVerified ? resolved?.executablePath === officialPath : resolved === null,
      `resolved=${JSON.stringify(resolved)}`
    )
    const status = await getCnbCliStatus({ location: { kind: 'native' } })
    check(
      'getCnbCliStatus reports the controlled install',
      officialVerified
        ? status.status === 'ready'
        : status.status === 'unverified' && status.error?.code === 'cnb_cli_hash_mismatch',
      `status=${status.status}`
    )
    const ssh = await resolveCnbCliEligibility({ kind: 'ssh', connectionId: 't' })
    check(
      'SSH terminal location cannot execute project credentials',
      !ssh.ok && ssh.code === 'cnb_cli_unreachable',
      'ssh unreachable'
    )
  } finally {
    process.env.PATH = savedPath
    process.env.HOME = savedHome
    process.env.USERPROFILE = savedUserProfile
  }
}
