import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildCnbChildEnv,
  decodeCnbEnvelope,
  CNB_API_ENDPOINT,
  stageVerifiedNativeCnbExecutable
} from './cnb-command-runtime'
import { sha256File, verifyCnbCliCandidate } from './cnb-cli-eligibility'
import { fileStatSignature } from '../../filesystem/file-stat-signature'
import { CNB_CLI_ARTIFACTS } from '../../../shared/cnb/contracts/cnb-cli-contract'
import { buildCnbWslHostEnv } from './cnb-wsl-execution'

// Security boundary: CLI login is resolved from the current user's home with no inherited
// token override; an unverified executable cannot read that login state.
describe('CNB command security boundary', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'orca-cnb-security-test-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('builds an isolated child env using the CLI login home without token overrides', () => {
    const previous = { ...process.env }
    Object.assign(process.env, {
      GH_TOKEN: 'PARENT_GH_TOKEN',
      CNB_TOKEN: 'PARENT_CNB_TOKEN',
      CNB_SITE_OVERRIDE: 'https://evil.example',
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
      ORCA_PARENT_LEAK: 'PARENT_SECRET'
    })
    try {
      for (const platform of ['linux', 'win32'] as const) {
        const env = buildCnbChildEnv({
          homeDirectory: '/n/home',
          runDirectory: '/n/run',
          platform
        })
        expect(env.CNB_API_ENDPOINT).toBe(CNB_API_ENDPOINT)
        expect(env.CNB_TOKEN).toBeUndefined()
        expect(env.GH_TOKEN).toBeUndefined()
        expect(env.CNB_SITE_OVERRIDE).toBeUndefined()
        expect(env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined()
        expect(env.ORCA_PARENT_LEAK).toBeUndefined()
        expect(env.HOME).toBe('/n/home')
        if (platform === 'win32') {
          expect(env.USERPROFILE).toBe('/n/home')
        }
        expect(env.PATH).not.toContain('evil')
      }
    } finally {
      for (const key of [
        'GH_TOKEN',
        'CNB_TOKEN',
        'CNB_SITE_OVERRIDE',
        'NODE_TLS_REJECT_UNAUTHORIZED',
        'ORCA_PARENT_LEAK'
      ]) {
        if (previous[key] === undefined) {
          delete process.env[key]
        } else {
          process.env[key] = previous[key]
        }
      }
    }
  })

  it('rejects non-integer and out-of-band HTTP statuses in the JSON envelope', () => {
    expect(decodeCnbEnvelope('{"status":"200","data":{}}')).toBe('format_error')
    expect(decodeCnbEnvelope('{"status":200.5,"data":{}}')).toBe('format_error')
    expect(decodeCnbEnvelope('{"status":99,"data":{}}')).toBe('format_error')
    expect(decodeCnbEnvelope('{"status":600,"data":{}}')).toBe('format_error')
    expect(decodeCnbEnvelope('{"status":0,"data":{}}')).toBe('format_error')
    expect(decodeCnbEnvelope('not json')).toBe('format_error')
    expect(decodeCnbEnvelope('{"status":200,"data":{"id":"9"}}')).toEqual({
      status: 200,
      data: { id: '9' }
    })
  })

  it('rejects a same-named candidate whose digest is not a locked official artifact', async () => {
    const impostor = join(directory, process.platform === 'win32' ? 'cnb.EXE' : 'cnb')
    await writeFile(impostor, Buffer.from('not the official binary'))
    const eligibility = await verifyCnbCliCandidate(
      { executablePath: impostor },
      process.platform,
      process.arch
    )
    expect(eligibility.ok).toBe(false)
    expect(eligibility.ok === false && eligibility.code).toBe('cnb_cli_hash_mismatch')
  })

  it('executes from a private verified copy when the discovered file changes', async () => {
    const sourceDirectory = join(directory, 'source')
    await mkdir(sourceDirectory)
    const source = join(sourceDirectory, process.platform === 'win32' ? 'cnb.exe' : 'cnb')
    await writeFile(source, 'verified source bytes')
    const originalHash = await sha256File(source)
    const metadata = await stat(source, { bigint: true })
    const identity = {
      executablePath: source,
      sha256: originalHash,
      signature: `${fileStatSignature(metadata)}:${originalHash}`,
      artifact: CNB_CLI_ARTIFACTS[0]
    }

    const staged = await stageVerifiedNativeCnbExecutable(identity, directory)
    expect(staged).not.toBe(source)
    expect(await readFile(staged, 'utf8')).toBe('verified source bytes')
    await writeFile(source, 'replaced source bytes')
    expect(await sha256File(staged)).toBe(originalHash)
  })

  it('forwards only the pinned endpoint into WSL', () => {
    const previous = process.env.WSLENV
    process.env.WSLENV = 'GH_TOKEN:HOST_SECRET'
    try {
      const env = buildCnbWslHostEnv()
      expect(env.CNB_TOKEN).toBeUndefined()
      expect(env.WSLENV).toBe('CNB_API_ENDPOINT/u')
      expect(env.GH_TOKEN).toBeUndefined()
      expect(env.HOST_SECRET).toBeUndefined()
    } finally {
      if (previous === undefined) {
        delete process.env.WSLENV
      } else {
        process.env.WSLENV = previous
      }
    }
  })
})
