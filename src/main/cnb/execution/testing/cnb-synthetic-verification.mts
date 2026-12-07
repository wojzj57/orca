// Standalone synthetic verification of the 01 CNB command runtime. Run with:
//   pnpm exec tsx src/main/cnb/execution/testing/cnb-synthetic-verification.mts
// Exercises the real runCnbCommand / buildCnbChildEnv / decodeCnbEnvelope /
// verifyCnbCliCandidate against a local Node shim. No real CLI, network, Electron.
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  runCnbCommand,
  buildCnbChildEnv,
  decodeCnbEnvelope,
  CNB_COMMAND_REGISTRY
} from '../cnb-command-runtime.ts'
import { verifyCnbCliCandidate, type CnbCliFileIdentity } from '../cnb-cli-eligibility.ts'
import { CNB_CLI_ARTIFACTS } from '../../../../shared/cnb/contracts/cnb-cli-contract.ts'
import { verifyCnbCliDiscovery } from './cnb-discovery-verification.ts'

const SOURCE_SHIM = join(import.meta.dirname, 'synthetic-cnb.cjs')

const results: string[] = []
function check(label: string, pass: boolean, detail: string) {
  results.push(`${pass ? 'PASS' : 'FAIL'} | ${label} | ${detail}`)
}

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'orca-cnb-synth-'))
  // Copy the shim to an ASCII-only path: cmd.exe mangles non-ASCII paths under this checkout.
  const shim = join(directory, 'synthetic-cnb.cjs')
  const CAPTURE = join(directory, 'last-capture.json')
  const HELPER_CAPTURE = join(directory, 'helper-capture.json')
  const SCENARIO = join(directory, 'scenario.txt')
  await writeFile(shim, await readFile(SOURCE_SHIM))
  const wrapper = join(directory, 'cnb.cmd')
  await writeFile(wrapper, `@echo off\r\n"${process.execPath}" "${shim}" %*\r\n`)

  const wrapperBytes = await readFile(wrapper)
  const sha256 = createHash('sha256').update(wrapperBytes).digest('hex')
  const metadata = await stat(wrapper, { bigint: true })
  const signature = [
    metadata.dev,
    metadata.ino,
    metadata.size,
    metadata.mtimeNs,
    metadata.ctimeNs
  ].join(':')
  const identity: CnbCliFileIdentity = {
    executablePath: wrapper,
    sha256,
    signature,
    // A locked artifact descriptor satisfies the type; reverify checks only sha256/signature.
    artifact: CNB_CLI_ARTIFACTS[0]
  }

  // Pollute the parent env; the constructed child env must not inherit any of it.
  Object.assign(process.env, {
    ORCA_PARENT_LEAK_TOKEN: 'PARENT_SECRET',
    GH_TOKEN: 'PARENT_GH_TOKEN',
    CNB_TOKEN: 'PARENT_TOKEN_OVERRIDE',
    CNB_SITE_OVERRIDE: 'https://evil.example',
    NODE_TLS_REJECT_UNAUTHORIZED: '0'
  })

  try {
    // 1. Env allowlist + argv of the two registered commands + one JSON envelope.
    const ok = await runCnbCommand<{ userId: string; username: string }>({
      operation: 'read-user-profile',
      params: {},
      identity,
      platform: process.platform
    })
    let capture: { args?: string[]; env: Record<string, unknown> } = { env: {} }
    try {
      capture = JSON.parse(await readFile(CAPTURE, 'utf8'))
    } catch {
      check('shim produced a capture', false, `no capture file; outcome=${JSON.stringify(ok)}`)
    }
    capture.env ??= {}
    const helperCapture: {
      args: string[]
      input: string
      env: Record<string, unknown>
      config: string
    } = JSON.parse(await readFile(HELPER_CAPTURE, 'utf8'))
    check(
      'helper requests only exact cnb.cool host in neutral repository',
      JSON.stringify(helperCapture.args) === JSON.stringify(['git-credential', 'get']) &&
        helperCapture.input === 'protocol=https\nhost=cnb.cool\npath=orca/session.git\n\n' &&
        helperCapture.config.includes('https://cnb.cool/orca/session.git') &&
        helperCapture.env.CNB_TOKEN === null,
      `exact=${helperCapture.input.includes('host=cnb.cool')}; parentTokenOmitted=${helperCapture.env.CNB_TOKEN === null}`
    )
    check(
      'users get-user-info --verbose argv',
      JSON.stringify(capture.args) === JSON.stringify(['users', 'get-user-info', '--verbose']),
      `args=${JSON.stringify(capture.args)}`
    )
    check(
      'CNB_API_ENDPOINT pinned',
      capture.env.CNB_API_ENDPOINT === 'https://api.cnb.cool',
      `=${String(capture.env.CNB_API_ENDPOINT)}`
    )
    check(
      'parent env leak blocked',
      capture.env.ORCA_PARENT_LEAK_TOKEN === null &&
        capture.env.GH_TOKEN === null &&
        capture.env.CNB_SITE_OVERRIDE === null &&
        capture.env.NODE_TLS_REJECT_UNAUTHORIZED === null,
      `leak=${JSON.stringify({ l: capture.env.ORCA_PARENT_LEAK_TOKEN, g: capture.env.GH_TOKEN, s: capture.env.CNB_SITE_OVERRIDE, t: capture.env.NODE_TLS_REJECT_UNAUTHORIZED })}`
    )
    check(
      'single JSON envelope success',
      ok.ok === true && ok.value?.userId === '42',
      `outcome=${JSON.stringify(ok)}`
    )
    check(
      'CLI helper credential used and CLI login home retained',
      capture.env.CNB_TOKEN === 'SYNTHETIC_HELPER_TOKEN' && capture.env.HOME === homedir(),
      `helperToken=${capture.env.CNB_TOKEN === 'SYNTHETIC_HELPER_TOKEN'}; home=${capture.env.HOME === homedir()}`
    )

    // 2. repositories get-by-id --repo <path> --verbose + data.path consistency.
    const repo = { host: 'cnb.cool' as const, path: 'nested/team/repo' }
    const repoResult = await runCnbCommand<{ repositoryId: string }>({
      operation: 'read-repository-metadata',
      params: { repository: repo },
      identity,
      platform: process.platform
    })
    const repoCapture = JSON.parse(await readFile(CAPTURE, 'utf8'))
    check(
      'get-by-id argv with full path',
      JSON.stringify(repoCapture.args) ===
        JSON.stringify(['repositories', 'get-by-id', '--repo', repo.path, '--verbose']),
      `args=${JSON.stringify(repoCapture.args)}`
    )
    check(
      'repository data.path matches request',
      repoResult.ok && repoResult.value?.repositoryId === 'repo-9',
      `outcome=${JSON.stringify(repoResult)}`
    )

    // 3. The pinned CLI's signed-out text and verified HTTP 401 require cnb login.
    await writeFile(SCENARIO, 'signedout')
    const signedOut = await runCnbCommand({
      operation: 'read-user-profile',
      params: {},
      identity,
      platform: process.platform
    })
    check(
      'official CLI signed-out response -> login required',
      !signedOut.ok && signedOut.code === 'cnb_login_required',
      `outcome=${JSON.stringify(signedOut)}`
    )
    // Verified-envelope HTTP errors (401/403/404 with exit 3) outrank process failure.
    for (const status of [401, 403, 404]) {
      await writeFile(SCENARIO, `http${status}`)
      const outcome = await runCnbCommand({
        operation: 'read-user-profile',
        params: {},
        identity,
        platform: process.platform
      })
      check(
        `HTTP ${status} fixed code`,
        !outcome.ok &&
          outcome.httpStatus === status &&
          (status !== 401 || outcome.code === 'cnb_login_required'),
        `outcome=${JSON.stringify(outcome)}`
      )
    }

    // 4. Malformed output / output limit.
    await writeFile(SCENARIO, 'malformed')
    const malformed = await runCnbCommand({
      operation: 'read-user-profile',
      params: {},
      identity,
      platform: process.platform
    })
    check(
      'malformed stdout -> format error',
      !malformed.ok && malformed.code === 'cnb_format_error',
      `outcome=${JSON.stringify(malformed)}`
    )
    await writeFile(SCENARIO, 'oversize')
    const oversize = await runCnbCommand({
      operation: 'read-user-profile',
      params: {},
      identity,
      platform: process.platform
    })
    check(
      'stdout over 8MiB -> output limit',
      !oversize.ok && oversize.code === 'cnb_output_limit',
      `outcome=${JSON.stringify(oversize)}`
    )

    // 5. decodeCnbEnvelope status must be numeric.
    check(
      'status must be numeric',
      decodeCnbEnvelope('{"status":"200","data":{}}') === 'format_error',
      'string status rejected'
    )

    // 6. Cancellation: one subscriber aborts, the child is terminated.
    await writeFile(SCENARIO, 'slow')
    const controller = new AbortController()
    const slowPromise = runCnbCommand({
      operation: 'read-user-profile',
      params: {},
      identity,
      platform: process.platform,
      signal: controller.signal
    })
    setTimeout(() => controller.abort(), 150)
    const cancelled = await slowPromise
    check(
      'abort -> cancelled code',
      !cancelled.ok && cancelled.code === 'cnb_cancelled',
      `outcome=${JSON.stringify(cancelled)}`
    )
    // Native cancellation is fully observed; the guest-stop marker is WSL-only (F-19).
    check(
      'native abort has no guest-stop-unverified marker',
      !cancelled.ok && !('guestStopUnverified' in cancelled),
      `outcome=${JSON.stringify(cancelled)}`
    )

    // 7. Same-named candidate with a non-matching digest is rejected before CLI login access.
    const badCandidate = await verifyCnbCliCandidate(
      { executablePath: wrapper },
      process.platform,
      process.arch
    )
    check(
      'digest mismatch candidate rejected',
      !badCandidate.ok && badCandidate.code === 'cnb_cli_hash_mismatch',
      `eligibility=${JSON.stringify(badCandidate)}`
    )

    // 8. Runtime owns argv; callers cannot pass an arbitrary executable path.
    check(
      'registry argv is fixed',
      typeof CNB_COMMAND_REGISTRY['read-user-profile'].argv === 'function' &&
        typeof CNB_COMMAND_REGISTRY['read-repository-metadata'].argv === 'function',
      'two named operations'
    )

    // 9. buildCnbChildEnv keeps only OS/interpreter + pinned endpoint + login home.
    const env = buildCnbChildEnv({
      homeDirectory: '/n/home',
      runDirectory: '/n/run',
      platform: 'linux'
    })
    check(
      'linux env minimal',
      env.CNB_API_ENDPOINT === 'https://api.cnb.cool' &&
        !('CNB_TOKEN' in env) &&
        env.HOME === '/n/home' &&
        env.PATH === '/usr/bin:/bin' &&
        !('GH_TOKEN' in env) &&
        !('NODE_TLS_REJECT_UNAUTHORIZED' in env),
      `keys=${Object.keys(env).join(',')}`
    )

    // 10. Discovery closed loop, isolated from the developer's real install.
    await verifyCnbCliDiscovery(directory, check)
  } finally {
    await rm(directory, { recursive: true, force: true })
    try {
      await rm(CAPTURE, { force: true })
      await rm(HELPER_CAPTURE, { force: true })
    } catch {
      /* shim may not have written it */
    }
  }

  console.log('\n=== CNB synthetic CLI verification ===')
  for (const line of results) {
    console.log(line)
  }
  const failures = results.filter((line) => line.startsWith('FAIL'))
  console.log(`\n${results.length - failures.length}/${results.length} checks passed`)
  if (failures.length) {
    process.exitCode = 1
  }
}

void main()
