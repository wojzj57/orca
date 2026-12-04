#Requires -Version 7.3

param(
  [Parameter(Mandatory)] [string] $Tag,
  [Parameter(Mandatory)] [string] $ExpectedCommit
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

if (-not $IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
  throw 'This package requires a Windows x64 runner.'
}

Set-Location (Resolve-Path (Join-Path $PSScriptRoot '../../../..'))
$baseVersion = (Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).version
$basePattern = [regex]::Escape($baseVersion)
if ($Tag -cnotmatch "^fork-step1-v$basePattern\.([1-9][0-9]*)$") {
  throw "Expected a verification tag of the form fork-step1-v$baseVersion.<attempt>."
}
$version = "$baseVersion-fork.step1.$($Matches[1])"
$commit = git rev-parse HEAD
if ($commit -cne $ExpectedCommit -or $commit -cne (git rev-parse "refs/tags/$Tag^{commit}")) {
  throw 'The checkout, expected commit, and verification tag must match.'
}
$env:ORCA_LOCAL_BUILD_VERSION = $version
$env:ORCA_BUILD_COMMIT = $commit
$env:ORCA_BACKGROUND_LAUNCH = '1'
$env:ORCA_PNPM_GLOBAL_VIRTUAL_STORE = '0'
$env:ORCA_REUSE_PREPARED_NATIVE_RUNTIME = '1'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'

pnpm install --frozen-lockfile --ignore-scripts
# Use the locked Windows binary directly because Bun's postinstall moves it out of the platform package.
$bunManifest = node -p 'require.resolve("bun/package.json")'
$bunBinary = node -p 'require("node:module").createRequire(require.resolve("bun/package.json")).resolve("@oven/bun-windows-x64/bin/bun.exe")'
$bunEntrypoint = Join-Path (Split-Path $bunManifest) 'bin/bun.exe'
Copy-Item -LiteralPath $bunBinary -Destination $bunEntrypoint -Force
if ((& $bunEntrypoint --version) -cne (Get-Content -Raw -LiteralPath 'config/.bun-version').Trim()) {
  throw 'The Bun binary does not match the repository pin.'
}
pnpm --dir mobile install --frozen-lockfile
pnpm run build:packages
node config/scripts/native-build/node-addons/ensure-native-runtime.mjs --runtime=electron
pnpm run build:release
pnpm exec electron-builder --config config/electron-builder.config.cjs --win nsis --x64 --publish never

$app = Get-Item -LiteralPath 'dist/win-unpacked/Orca.exe'
$installer = Get-Item -LiteralPath 'dist/orca-windows-setup.exe'
node -e 'const { readPeMachine, PE_MACHINE } = require("./config/scripts/native-build/windows/windows-pe-machine.cjs"); if (readPeMachine(process.argv[1]) !== PE_MACHINE.x64) throw new Error("Packaged Orca.exe must be x64");' $app.FullName
$packagedVersion = (Get-Content -Raw -LiteralPath 'dist/win-unpacked/resources/app.asar.unpacked/out/package.json' | ConvertFrom-Json).version
if ($packagedVersion -cne $version) {
  throw "Expected packaged version $version, found $packagedVersion."
}

$installerSignature = Get-AuthenticodeSignature -LiteralPath $installer.FullName
$appSignature = Get-AuthenticodeSignature -LiteralPath $app.FullName
$evidence = [ordered]@{
  tag = $Tag
  commit = $commit
  version = $packagedVersion
  target = 'win32-x64-nsis'
  file = $installer.Name
  bytes = $installer.Length
  sha256 = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  installerSignature = [string] $installerSignature.Status
  installerSigner = $installerSignature.SignerCertificate.Subject
  appSignature = [string] $appSignature.Status
}
$json = $evidence | ConvertTo-Json
$json | Set-Content -LiteralPath 'dist/windows-x64-build.json' -Encoding utf8
$json
