// Run from the checkout root. All repositories and compiled legacy modules live in this fixture.
const assert = require('node:assert/strict')
const { execNativeFileSync } = require('@orca/process-host/native-process-spawn')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript-api')

const revision = '003379d77493'
const env = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_CONFIG_COUNT: '0',
  GIT_ALLOW_PROTOCOL: 'file'
}
function git(args) {
  return execNativeFileSync('git', args, { encoding: 'utf8', windowsHide: true, env }).trim()
}
const read = (file) => git(['show', `${revision}:${file}`])
const dir = path.resolve('.tmp')
fs.mkdirSync(dir, { recursive: true })
const fixture = fs.mkdtempSync(path.join(dir, 'legacy-origin-proof-'))
const gitLab = 'https://gitlab.example.test/owner/repo.git'
const gongfeng = 'https://git.woa.com/team/source.git'
const sha = 'a'.repeat(40)

function loadLegacyFunctions() {
  const project = 'src/main/gitlab/projects/project-ref-parser'
  const commit = 'src/main/git/remotes/hosted-remote-url'
  const identity = 'src/shared/git/remotes/git-remote-identity'
  const modules = [
    project,
    commit,
    identity,
    'src/shared/git/remotes/git-remote-host-alias',
    'src/shared/git/remotes/public-forge-host'
  ]
  for (const name of modules) {
    const dest = path.join(fixture, `${name}.js`)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    const { outputText } = ts.transpileModule(read(`${name}.ts`), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    })
    fs.writeFileSync(dest, outputText)
  }
  return {
    parseGitLabProjectRef: require(path.join(fixture, project)).parseGitLabProjectRef,
    buildHostedRemoteCommitUrl: require(path.join(fixture, commit)).buildHostedRemoteCommitUrl,
    deriveGitRemoteIdentity: require(path.join(fixture, identity)).deriveGitRemoteIdentity
  }
}

function probeOrigins() {
  const { parseGitLabProjectRef, buildHostedRemoteCommitUrl, deriveGitRemoteIdentity } =
    loadLegacyFunctions()
  const bare = path.join(fixture, 'mixed.git')
  git(['init', '--bare', '--quiet', bare])
  function probe(name, rawOrigin, upstream, rewrite) {
    const cmd = ['-C', bare]
    git([...cmd, 'config', 'remote.origin.url', rawOrigin])
    git([...cmd, 'config', 'remote.upstream.url', upstream])
    if (rewrite) {
      cmd.push('-c', `url.${rewrite}.insteadOf=${rawOrigin}`)
    }
    const remote = deriveGitRemoteIdentity(git([...cmd, 'remote', '-v']))
    const effective = git([...cmd, 'remote', 'get-url', 'origin'])
    const commitLink = buildHostedRemoteCommitUrl(effective, sha)
    const raw = git([...cmd, 'config', '--get', 'remote.origin.url'])
    console.log(JSON.stringify({ name, selected: remote, raw, effective, commitLink }))
    return { remote, commitLink, effective, raw }
  }
  const actualGitLab = probe('GitLab origin / Gongfeng upstream', gitLab, gongfeng)
  const actualGongfeng = probe('Gongfeng origin / GitLab upstream', gongfeng, gitLab)
  const rewritten = probe(
    'same raw GitLab origin / rewritten to Gongfeng',
    gitLab,
    gongfeng,
    gongfeng
  )
  assert.equal(
    parseGitLabProjectRef(actualGitLab.effective, ['gitlab.example.test']).host,
    'gitlab.example.test'
  )
  assert.equal(actualGitLab.remote.remoteUrl, gongfeng)
  assert.equal(actualGongfeng.remote.remoteUrl, gitLab)
  assert.equal(actualGitLab.commitLink, null)
  assert.equal(actualGongfeng.commitLink, null)
  assert.deepEqual(rewritten.remote, actualGitLab.remote)
  assert.equal(rewritten.raw, actualGitLab.raw)
  assert.equal(rewritten.commitLink, actualGitLab.commitLink)
  assert.equal(rewritten.effective, gongfeng)
}

function checkTransport() {
  const remote = path.join(fixture, 'transport.git')
  const writer = path.join(fixture, 'writer')
  const reader = path.join(fixture, 'reader')
  git(['init', '--bare', '--quiet', remote])
  git(['-C', remote, 'symbolic-ref', 'HEAD', 'refs/heads/main'])
  git(['clone', '--quiet', remote, writer])
  git(['-C', writer, 'remote', 'add', 'upstream', gongfeng])
  const commit = () =>
    git([
      '-C',
      writer,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=local@example.test',
      'commit',
      '--allow-empty',
      '-qm',
      'fixture'
    ])
  commit()
  git(['-C', writer, 'push', '--quiet', 'origin', 'main'])
  git(['clone', '--quiet', remote, reader])
  git(['-C', reader, 'remote', 'add', 'upstream', gitLab])
  commit()
  git(['-C', writer, 'push', '--quiet', 'origin', 'main'])
  git(['-C', reader, 'fetch', '--quiet', 'origin'])
  git(['-C', reader, 'pull', '--ff-only', '--quiet', 'origin', 'main'])
  const head = git(['-C', writer, 'rev-parse', 'HEAD'])
  assert.equal(git(['-C', reader, 'rev-parse', 'HEAD']), head)
  assert.equal(git(['-C', reader, 'rev-parse', 'origin/main']), head)
  console.log('Local file transport: push, fetch and fast-forward pull reached the same commit.')
}

try {
  const catalog = read('src/shared/rpc-contract/rpc-params-catalog.generated.ts')
  const urls = [...catalog.matchAll(/'(git\.\w*Url)'\s*:/g)]
    .map((m) => m[1])
    .sort((left, right) => left.localeCompare(right, 'en'))
  assert.deepEqual(urls, ['git.remoteCommitUrl', 'git.remoteFileUrl'])
  console.log('Legacy Git URL RPCs:', urls.join(', '))
  probeOrigins()
  checkTransport()
} finally {
  const resolved = fs.realpathSync(fixture)
  assert.equal(path.dirname(resolved), fs.realpathSync(dir))
  assert.ok(path.basename(resolved).startsWith('legacy-origin-proof-'))
  fs.rmSync(resolved, { recursive: true })
}
