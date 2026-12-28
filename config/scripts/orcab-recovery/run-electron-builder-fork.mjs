#!/usr/bin/env node
// Programmatic electron-builder invocation that injects NSIS defines through the real
// PackagerOptions.effectiveOptionComputed hook (a Packager option, not a Configuration key).

import { existsSync, statSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Arch, Platform } from 'app-builder-lib'
import { resolve, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { WinPackager } = require('app-builder-lib/out/winPackager')
const { NsisTarget } = require('app-builder-lib/out/targets/nsis/NsisTarget')
const {
  AppPackageHelper,
  CopyElevateHelper,
  nsisTemplatesDir,
  UninstallerReader
} = require('app-builder-lib/out/targets/nsis/nsisUtil')

// On Windows the default builder runs the intermediate installer to extract the uninstaller.
class OfflineNsisTarget extends NsisTarget {
  async computeScriptAndSignUninstaller(defines, commands, installerPath, header, archs) {
    const script = readFileSync(resolve(nsisTemplatesDir, 'installer.nsi'), 'utf8')
    const output = `${installerPath}.__uninstaller.exe`
    defines.BUILD_UNINSTALLER = null
    defines.UNINSTALLER_OUT_FILE = output
    await this.executeMakensis(
      defines,
      commands,
      header + (await this.computeFinalScript(script, false, archs))
    )
    await UninstallerReader.exec(installerPath, output)
    await this.packager.signIf(output)
    delete defines.BUILD_UNINSTALLER
    return { script, isCustomScript: false }
  }
}

class OfflineWindowsPackager extends WinPackager {
  createTargets(targets, mapper) {
    for (const name of targets) {
      if (name !== 'nsis') {
        throw new Error('Only an offline NSIS build is supported.')
      }
      mapper(
        name,
        (out) =>
          new OfflineNsisTarget(this, out, name, new AppPackageHelper(new CopyElevateHelper()))
      )
    }
  }
}

const ROOT = resolve(import.meta.dirname, '../../..')
const { applyRecoveryNsisDefines } = require('./orcab-nsis-payload.cjs')

export function collectRunnerProblems({ config, env = process.env } = {}) {
  const problems = []
  if (env.ORCA_FORK_RELEASE !== '1') {
    problems.push('ORCA_FORK_RELEASE=1 is required for the Fork NSIS build.')
  }
  if (config?.productName !== 'Orcab') {
    problems.push('The loaded configuration is not the Windows x64 Fork Orcab shape.')
  }
  if ('effectiveOptionComputed' in (config ?? {})) {
    problems.push('effectiveOptionComputed must not appear in the configuration object.')
  }
  return problems
}

// @electron/get otherwise fetches SHASUMS256 even on a cache hit. Use the locked distribution's hashes.
export function localElectronChecksums(root) {
  const pinned = require(resolve(root, 'package.json')).devDependencies.electron
  const manifest = require.resolve('electron/package.json', { paths: [root] })
  const checksums = require(resolve(manifest, '..', 'checksums.json'))
  const file = `electron-v${pinned}-win32-x64.zip`
  if (require(manifest).version !== pinned || !/^[a-f0-9]{64}$/.test(checksums[file])) {
    throw new Error('The locked Electron x64 distribution checksum is missing or mismatched.')
  }
  return { force: false, checksums: { [file]: checksums[file] } }
}

// Stamp only an isolated input. ASAR hashes unpacked files before afterPack, and out/ is shared by later builds.
export function stageForkCliMetadata(root, config, version) {
  const original = JSON.parse(readFileSync(resolve(root, 'out/package.json'), 'utf8'))
  if (
    original.type !== 'commonjs' ||
    config.extraMetadata?.version !== version ||
    !/^\d+\.\d+\.\d+-[ab][1-9]\d*$/.test(version) ||
    original.version !== version.split('-')[0]
  ) {
    throw new Error('Missing or mismatched compiled CLI metadata.')
  }
  const scratch = resolve(root, '.tmp')
  mkdirSync(scratch, { recursive: true })
  const from = mkdtempSync(resolve(scratch, 'orcab-cli-'))
  writeFileSync(
    resolve(from, 'package.json'),
    `${JSON.stringify({ ...original, version }, null, 2)}\n`,
    { flag: 'wx' }
  )
  const source = relative(root, from).replaceAll('\\', '/')
  return {
    ...config,
    files: [
      ...config.files,
      '!out/package.json',
      { from: source, to: 'out', filter: ['package.json'] }
    ],
    asarUnpack: [...config.asarUnpack, `${source}/package.json`]
  }
}

export async function runElectronBuilderFork({
  root = ROOT,
  env = process.env,
  buildImpl,
  loadConfig = () => require(resolve(root, 'config/electron-builder.config.cjs'))
} = {}) {
  const config = loadConfig()
  const problems = collectRunnerProblems({ config, env })
  if (problems.length > 0) {
    throw new Error(problems.join(' '))
  }
  if (env.ORCA_FORK_SKIP_INSTALL === '1') {
    if (config.electronDist || config.electronDownload) {
      throw new Error('Unexpected Electron distribution override for this local build.')
    }
    config.electronDownload = localElectronChecksums(root)
  }
  const build = buildImpl ?? (await import('electron-builder')).build
  await build({
    config: stageForkCliMetadata(root, config, env.ORCA_LOCAL_BUILD_VERSION),
    publish: 'never',
    platformPackagerFactory: (info) => new OfflineWindowsPackager(info),
    targets: new Map([[Platform.WINDOWS, new Map([[Arch.x64, ['nsis']]])]]),
    effectiveOptionComputed: async ([defines, commands]) => {
      const result = applyRecoveryNsisDefines([defines, commands], { root, forkRelease: true })
      if (!result.ok) {
        throw new Error(result.problems.join(' '))
      }
      // The normal single-file NSIS path must embed the app archive; a missing APP_64 produces a stub.
      if (
        defines.PRODUCT_FILENAME !== 'Orca' ||
        defines.APP_GUID !== '5ecddd99-0232-5c6a-9fed-434ad9439c1e'
      ) {
        throw new Error('The packaged Windows executable or registration identity changed.')
      }
      const archive = defines.APP_64
      if (
        typeof archive !== 'string' ||
        !existsSync(archive) ||
        statSync(archive).size < 100 * 1024 * 1024
      ) {
        throw new Error(
          'The NSIS build has no embedded x64 application archive; refusing a stub installer.'
        )
      }
      return false
    }
  })
  return { ok: true }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runElectronBuilderFork().catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}
