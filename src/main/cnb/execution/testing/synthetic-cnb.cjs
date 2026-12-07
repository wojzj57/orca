// Synthetic cnb shim for local verification only. It receives the runtime's fixed
// registry argv and its constructed child env, records both, and emits the same JSON
// envelope shape as the official CLI. No real binary, network, or Electron.
// The scenario is selected from a disposable file beside this shim.
// Async node:fs/promises keeps this out of the main sync-fs ratchet even once tracked.
const fs = require('node:fs/promises')
const path = require('node:path')

const args = process.argv.slice(2)
const capture = {
  args,
  env: {
    CNB_API_ENDPOINT: process.env.CNB_API_ENDPOINT,
    CNB_TOKEN: process.env.CNB_TOKEN ?? null,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    // Proof that polluted parent env does not leak into the constructed child env.
    ORCA_PARENT_LEAK_TOKEN: process.env.ORCA_PARENT_LEAK_TOKEN ?? null,
    GH_TOKEN: process.env.GH_TOKEN ?? null,
    CNB_SITE_OVERRIDE: process.env.CNB_SITE_OVERRIDE ?? null,
    NODE_TLS_REJECT_UNAUTHORIZED: process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? null
  }
}

function emit(status, data) {
  process.stdout.write(JSON.stringify({ status, data }))
}

async function main() {
  const scenario = await fs.readFile(path.join(__dirname, 'scenario.txt'), 'utf8').catch(() => 'ok')
  if (args[0] === 'git-credential') {
    let input = ''
    for await (const chunk of process.stdin) {
      input += chunk
    }
    const config = await fs
      .readFile(path.join(process.cwd(), '.git', 'config'), 'utf8')
      .catch(() => '')
    await fs.writeFile(
      path.join(__dirname, 'helper-capture.json'),
      JSON.stringify({ args, input, env: capture.env, config })
    )
    if (
      scenario === 'signedout' ||
      input !== 'protocol=https\nhost=cnb.cool\npath=orca/session.git\n\n' ||
      !config.includes('https://cnb.cool/orca/session.git')
    ) {
      process.exitCode = 1
      return
    }
    process.stdout.write('username=cnb\npassword=SYNTHETIC_HELPER_TOKEN\n')
    return
  }
  // Persist the capture before any stdout so the harness can read it after the child exits.
  await fs.writeFile(path.join(__dirname, 'last-capture.json'), JSON.stringify(capture))

  if (scenario === 'slow') {
    // Stay alive until the AbortSignal terminates this child; no blocking fs poll needed.
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    emit(200, { id: '42', username: 'alice' })
  } else if (scenario === 'malformed') {
    process.stdout.write('{not json')
  } else if (scenario === 'oversize') {
    process.stdout.write('x'.repeat(9 * 1024 * 1024))
  } else if (scenario === 'http401' || scenario === 'http403' || scenario === 'http404') {
    emit(Number(scenario.slice(4)), { message: 'denied' })
    process.exitCode = 3
  } else {
    const isProfile = args[0] === 'users'
    const repo = args[args.indexOf('--repo') + 1]
    emit(200, isProfile ? { id: '42', username: 'alice' } : { id: 'repo-9', path: repo })
  }
}

void main()
