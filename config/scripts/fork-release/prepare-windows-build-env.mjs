#!/usr/bin/env node
// Emit the Windows x64 MSVC environment for the fork package job, discovered from the runner (no hardcoded paths).
// Usage: node prepare-windows-build-env.mjs >> "$GITHUB_ENV"  (or --json for local inspection).

import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')

/** VsDevCmd on some runner images reports VSCMD_VER=17.0 and a trailing-slash SDK version;
 * repo-wide parseWindowsCompilerEnvironment rejects those, so normalize this job's capture only. */
function parseForkCompilerEnvironment(output, arch) {
  const lines = output.split(/\r?\n/)
  const marker = lines.indexOf('ORCA_WINDOWS_NATIVE_ENVIRONMENT')
  if (marker === -1) {
    return null
  }
  const wanted =
    /^(PATH|INCLUDE|LIB|LIBPATH|VCINSTALLDIR|VSINSTALLDIR|VisualStudioVersion|VSCMD_.+|VCTools.+|WindowsSDK.+|UniversalCRT.+|UCRTVersion)$/i
  const environment = {}
  for (const line of lines.slice(marker + 1)) {
    const separator = line.indexOf('=')
    if (separator > 0 && wanted.test(line.slice(0, separator))) {
      environment[line.slice(0, separator)] = line.slice(separator + 1)
    }
  }
  const value = (name) =>
    Object.entries(environment).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
  if (!value('VCINSTALLDIR') || !value('PATH') || !value('WindowsSDKVersion')) {
    return null
  }
  const target = value('VSCMD_ARG_TGT_ARCH')?.toLowerCase()
  if (!(target === arch || (arch === 'x64' && target === 'amd64'))) {
    return null
  }
  return environment
}

export function collectWindowsBuildEnvironment({
  platform = process.platform,
  arch = process.arch,
  env = process.env
} = {}) {
  if (platform !== 'win32') {
    return { entries: [], problems: ['Windows build environment is only needed on win32.'] }
  }
  const require = createRequire(resolve(ROOT, 'package.json'))
  const { mergeWindowsCompilerEnvironment } = require(
    resolve(ROOT, 'config/scripts/native-build/windows/initialize-windows-native-toolchain.mjs')
  )
  const { runProcessSync } = require('@orca/process-host')
  const programFiles = Object.entries(env)
    .filter(([key]) => /^(ProgramFiles|ProgramFiles\(x86\))$/i.test(key))
    .map(([, value]) => value)
  const vswhere = programFiles
    .map((directory) => join(directory, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'))
    .find(existsSync)
  if (!vswhere) {
    return { entries: [], problems: ['Visual Studio discovery tool (vswhere.exe) is unavailable.'] }
  }
  const discovery = runProcessSync({
    program: vswhere,
    args: [
      '-latest',
      '-products',
      '*',
      '-utf8',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property',
      'installationPath'
    ],
    stdio: 'pipe',
    timeoutMs: 30_000
  })
  const installations = discovery.stdout.trim().split(/\r?\n/).filter(Boolean)
  if (discovery.code !== 0 || installations.length !== 1) {
    return { entries: [], problems: ['Visual Studio discovery did not select one compiler.'] }
  }
  const devcmd = join(installations[0], 'Common7', 'Tools', 'VsDevCmd.bat')
  if (!existsSync(devcmd)) {
    return { entries: [], problems: ['Visual Studio developer command is unavailable.'] }
  }
  const capture = runProcessSync({
    program: join(
      ROOT,
      'config/scripts/native-build/windows/capture-windows-native-environment.cmd'
    ),
    args: [],
    env: { ...env, ORCA_WINDOWS_VSDEVCMD: devcmd, ORCA_WINDOWS_NATIVE_ARCH: arch },
    stdio: 'pipe',
    timeoutMs: 60_000
  })
  const compiler = capture.code === 0 ? parseForkCompilerEnvironment(capture.stdout, arch) : null
  if (!compiler) {
    return {
      entries: [],
      problems: ['Visual Studio x64 compiler environment could not be discovered.']
    }
  }
  const merged = mergeWindowsCompilerEnvironment(env, compiler)
  const keys = [
    'PATH',
    'INCLUDE',
    'LIB',
    'LIBPATH',
    'VCINSTALLDIR',
    'VSINSTALLDIR',
    'VCToolsInstallDir',
    'WindowsSDKDir',
    'WindowsSDKVersion'
  ]
  const entries = Object.entries(merged)
    .filter(([name]) => keys.some((key) => key.toLowerCase() === name.toLowerCase()))
    .map(([name, value]) => ({ name, value: String(value) }))
  if (!entries.some((entry) => entry.name.toLowerCase() === 'path')) {
    return { entries: [], problems: ['Compiler environment has no PATH entry.'] }
  }
  return { entries, problems: [], compilerKeys: Object.keys(compiler) }
}

function main() {
  const { entries, problems } = collectWindowsBuildEnvironment()
  if (problems.length) {
    for (const problem of problems) {
      console.error(`::error::${problem}`)
    }
    process.exitCode = 1
    return
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(entries, null, 2))
    return
  }
  for (const { name, value } of entries) {
    console.log(`${name}=${value}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
