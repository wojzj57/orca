// Pure contract for the Windows x64 Fork display name and the independent recovery payload.
// The display name is the only visible brand change in the installer; every internal name,
// executable, protocol, CLI, data directory and identity marker stays untouched.

const ORCAB_DISPLAY_NAME = 'Orcab'
const OFFICIAL_DISPLAY_NAME = 'Orca'
const ORCA_EXECUTABLE = 'Orca.exe'
const ORCA_CLI = 'orca'
const ORCA_PROTOCOL = 'orca'
const ORCA_INTERNAL_APP_NAME = 'Orca'
const RECOVERY_DIR_NAME = 'orcab-recovery'

// The independent recovery program is a single compiled exe carried by the NSIS installer.
// The source modules below are build inputs for that exe, NOT extraResources: emitting both
// would double the payload and leave a copy inside the client install directory.
const ORCAB_RECOVERY_ASSETS = [
  'config/scripts/orcab-recovery/windows-install-registry.mjs',
  'config/scripts/orcab-recovery/offline-package.mjs',
  'config/scripts/orcab-recovery/recovery-engine.mjs',
  'config/scripts/orcab-recovery/recovery-transaction.mjs',
  'config/scripts/orcab-recovery/recovery-transaction-results.mjs',
  'config/scripts/orcab-recovery/recovery-switch-gate.mjs',
  'config/scripts/orcab-recovery/recovery-entry.mjs',
  'config/scripts/orcab-recovery/data-adapter-runtime.mjs',
  'config/scripts/orcab-recovery/data-bridge.mjs',
  'config/scripts/orcab-recovery/windows-system-host.mjs',
  'config/scripts/orcab-recovery/orcab-installer-contract.cjs',
  'config/scripts/orcab-recovery/orcab-recovery-entry.ts',
  'config/scripts/orcab-recovery/build-recovery-runtime.mjs'
]
const ORCAB_RECOVERY_EXE_NAME = 'orcab-recovery.exe'
const ORCAB_RECOVERY_BUILD_OUTPUT = '.tmp/orcab-recovery-runtime/orcab-recovery.exe'
const ORCAB_INSTALLER_PAYLOAD_DIR = 'resources/build/orcab-recovery'

/** Fail-closed: an unknown or mixed build shape never gets the Orcab display name. */
function orcabDisplayName({ forkRelease, platform = 'win32', arch = 'x64' } = {}) {
  if (forkRelease === true && platform === 'win32' && arch === 'x64') {
    return ORCAB_DISPLAY_NAME
  }
  return OFFICIAL_DISPLAY_NAME
}

/** The NSIS payload is the sole copy of the independent recovery program. */
function orcabRecoveryExtraResources() {
  return []
}

/** Names electron-builder/NSIS derive from productName, kept under one verifiable contract. */
function collectInstallerIdentityProblems(
  config,
  { forkRelease, platform = 'win32', arch = 'x64' } = {}
) {
  const problems = []
  const expected = orcabDisplayName({ forkRelease, platform, arch })
  if (config.productName !== expected) {
    problems.push(`productName is ${config.productName}, expected ${expected}.`)
  }
  const nsis = config.nsis ?? {}
  if (nsis.shortcutName !== '${productName}') {
    problems.push('nsis.shortcutName must follow productName for desktop/Start Menu links.')
  }
  if (nsis.uninstallDisplayName !== '${productName}') {
    problems.push('nsis.uninstallDisplayName must follow productName for one uninstall entry.')
  }
  if (config.win?.executableName !== ORCA_EXECUTABLE.replace(/\.exe$/i, '')) {
    problems.push(
      `win.executableName must stay ${ORCA_EXECUTABLE.replace(/\.exe$/i, '')} (=> ${ORCA_EXECUTABLE}).`
    )
  }
  const protocol = config.protocols?.[0]
  if (protocol?.name !== ORCA_INTERNAL_APP_NAME || protocol?.schemes?.[0] !== ORCA_PROTOCOL) {
    problems.push(`The ${ORCA_PROTOCOL} protocol registration must stay unchanged.`)
  }
  // electron-builder uses the top-level appId when win.appId is absent; only a fork-shaped
  // Windows package overrides it with the fork's own uninstall registry identity.
  const expectedWinAppId = forkRelease ? 'com.wojzj57.orca' : undefined
  if (config.win?.appId !== expectedWinAppId) {
    problems.push('win.appId does not match the build identity.')
  }
  return problems
}

/** The recovery payload must never land inside app.asar, user data or the update cache. */
function collectRecoveryPayloadProblems(extraResources, { expected = true } = {}) {
  const problems = []
  const entries = orcabRecoveryExtraResources()
  if (!Array.isArray(extraResources)) {
    return ['win.extraResources must be an array.']
  }
  if (!expected) {
    const leaked = extraResources.filter(
      (item) => typeof item?.to === 'string' && item.to.startsWith(`${RECOVERY_DIR_NAME}/`)
    )
    return leaked.length === 0
      ? []
      : ['Official and dev builds must not carry the independent recovery entry.']
  }
  const matching = extraResources.filter(
    (item) => typeof item?.to === 'string' && item.to.startsWith(`${RECOVERY_DIR_NAME}/`)
  )
  if (matching.length !== entries.length) {
    problems.push(`Expected exactly ${entries.length} independent recovery entry resources.`)
  }
  for (const item of entries) {
    const found = matching.filter((entry) => entry.from === item.from && entry.to === item.to)
    if (found.length !== 1) {
      problems.push(`Recovery resource ${item.from} must map once to ${item.to}.`)
    }
  }
  for (const item of matching) {
    if (item.to.includes('..') || item.to.startsWith('/') || /[*?[\]{}]/.test(item.from)) {
      problems.push(`Recovery resource ${item.to} is not a plain, contained destination.`)
    }
  }
  return problems
}

module.exports = {
  OFFICIAL_DISPLAY_NAME,
  ORCAB_DISPLAY_NAME,
  ORCAB_RECOVERY_ASSETS,
  ORCA_CLI,
  ORCA_EXECUTABLE,
  ORCA_INTERNAL_APP_NAME,
  ORCA_PROTOCOL,
  RECOVERY_DIR_NAME,
  collectInstallerIdentityProblems,
  collectRecoveryPayloadProblems,
  orcabDisplayName,
  orcabRecoveryExtraResources,
  ORCAB_RECOVERY_EXE_NAME,
  ORCAB_RECOVERY_BUILD_OUTPUT,
  ORCAB_INSTALLER_PAYLOAD_DIR
}
