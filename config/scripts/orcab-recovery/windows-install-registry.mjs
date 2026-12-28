// Pure Windows installation-registration model for the single-install Orcab replacement.
// No registry, process or filesystem access: real hosts are injected by the recovery entry.

export const OFFICIAL_APP_ID = 'com.stablyai.orca'
export const FORK_APP_ID = 'com.wojzj57.orca'
export const ORCAB_DISPLAY_NAME = 'Orcab'
export const OFFICIAL_DISPLAY_NAME = 'Orca'
export const APP_EXECUTABLE_FILENAME = 'Orca.exe'
export const UNINSTALLER_FILENAME = 'Uninstall Orca.exe'
export const ORCA_INTERNAL_NAME = 'Orca'
export const ORCA_CLI_NAME = 'orca'

// NSIS derives the two registry keys from UUID.v5(appId, ELECTRON_BUILDER_NS_UUID).
export const INSTALL_GUID = Object.freeze({
  [OFFICIAL_APP_ID]: '2b325ec9-0ed1-575f-ad70-e08307aee879',
  [FORK_APP_ID]: '5ecddd99-0232-5c6a-9fed-434ad9439c1e'
})
export const UNINSTALL_KEY_PREFIX = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'

export const HIVE_CURRENT_USER = 'HKCU'
export const HIVE_LOCAL_MACHINE = 'HKLM'
export const HIVES = [HIVE_CURRENT_USER, HIVE_LOCAL_MACHINE]

export const RECOVERY_TARGETS = ['official', 'previousFork', 'currentFork']
export const RECOVERY_LANES = ['official', 'a', 'b']

export function uninstallRegistryKey(appId) {
  if (appId !== OFFICIAL_APP_ID && appId !== FORK_APP_ID) {
    throw new Error(`Unknown Windows app id ${appId}.`)
  }
  return `${UNINSTALL_KEY_PREFIX}${INSTALL_GUID[appId]}`
}

export function registeredAppIds() {
  return [OFFICIAL_APP_ID, FORK_APP_ID]
}

/** NSIS installs per-user unless the user chose "all users"; the two hives can coexist. */
export function installModeForHive(hive) {
  return hive === HIVE_LOCAL_MACHINE ? 'all' : 'current'
}

export function registrationsFor(records) {
  return records.map((record, index) => ({ ...record, index }))
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeWindowsPath(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return ''
  }
  return value.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

/** A drive root, user profile or a program root is never a safe InstallLocation to replace. */
export function isDedicatedInstallLocation(location) {
  const normalized = normalizeWindowsPath(location)
  if (
    !/^[a-z]:\\/.test(normalized) ||
    /[<>"|?*:]/.test(normalized.slice(2)) ||
    [...normalized].some((c) => c.charCodeAt(0) < 32)
  ) {
    return false
  }
  const segments = normalized.split('\\').filter(Boolean)
  return segments.length >= 2 && !segments.some((segment) => /[. ]$/.test(segment))
}

/** Trailing separators and case differences must not turn one install into two. */
export function sameInstallLocation(left, right) {
  const a = normalizeWindowsPath(left)
  const b = normalizeWindowsPath(right)
  return a.length > 0 && a === b
}

export function isPathInside(location, root) {
  const path = normalizeWindowsPath(location)
  const base = normalizeWindowsPath(root)
  return base.length > 0 && path.startsWith(`${base}\\`)
}

/**
 * Reads the exact registry values electron-builder/NSIS writes. Unknown or unreadable data is
 * "unknown", never "absent": a destructive switch must not proceed on a failed registry read.
 */
export function classifyRegistration({
  hive,
  appId,
  displayName,
  displayVersion,
  installLocation,
  uninstallString,
  publisher,
  readError
}) {
  const result = {
    hive,
    appId,
    key: uninstallRegistryKey(appId),
    displayName: displayName ?? null,
    displayVersion: displayVersion ?? null,
    installLocation: installLocation ?? null,
    uninstallString: uninstallString ?? null,
    publisher: publisher ?? null,
    readError: readError ?? null,
    status: 'absent',
    lane: null,
    problems: []
  }
  if (readError) {
    result.status = 'unknown'
    result.problems.push(`Registry read failed for ${hive}\\${result.key}: ${readError}`)
    return result
  }
  const hasKey =
    displayName != null ||
    displayVersion != null ||
    installLocation != null ||
    uninstallString != null
  if (!hasKey) {
    return result
  }
  if (typeof installLocation !== 'string' || !installLocation) {
    result.status = 'unknown'
    result.problems.push(`${hive}\\${result.key} has no readable InstallLocation.`)
  } else if (!isDedicatedInstallLocation(installLocation)) {
    result.status = 'unknown'
    result.problems.push(
      `${hive}\\${result.key} InstallLocation is not a dedicated install folder.`
    )
  }
  if (typeof uninstallString !== 'string' || !uninstallString) {
    result.status = 'unknown'
    result.problems.push(`${hive}\\${result.key} has no readable UninstallString.`)
  }
  if (typeof displayVersion !== 'string' || !displayVersion) {
    result.status = 'unknown'
    result.problems.push(`${hive}\\${result.key} has no readable DisplayVersion.`)
  }
  if (result.status !== 'unknown' && result.problems.length > 0) {
    result.status = 'unknown'
  }
  if (result.status !== 'unknown') {
    result.status = 'present'
  }
  const lane = typeof displayVersion === 'string' ? releaseLane(displayVersion) : null
  result.lane = lane
  return result
}

/** The fork's version suffix is the only lane marker; official versions have none. */
export function releaseLane(version) {
  if (typeof version !== 'string') {
    return null
  }
  const fork = /^(\d+\.\d+\.\d+)-([ab])([1-9]\d*)$/.exec(version)
  if (fork) {
    return fork[2]
  }
  return /^\d+\.\d+\.\d+(?:[-+].*)?$/.test(version) ? 'official' : null
}

export function isForkBuildVersion(version) {
  const lane = releaseLane(version)
  return lane === 'a' || lane === 'b'
}

/** Display name must agree with the app id; a renamed fork key is not a new official install. */
export function expectedDisplayName(appId, { forkDisplay = ORCAB_DISPLAY_NAME } = {}) {
  return appId === FORK_APP_ID ? forkDisplay : OFFICIAL_DISPLAY_NAME
}

/**
 * Pre-switch ownership check. Every dangerous condition is returned as a blocking problem;
 * callers must refuse the switch when the returned list is non-empty.
 */
export function collectRegistrationProblems({
  registrations,
  installDir,
  runningIdentity = {},
  forkDisplay = ORCAB_DISPLAY_NAME
}) {
  const problems = []
  if (!Array.isArray(registrations)) {
    return ['No registration inventory was supplied.']
  }
  const expectedHives = new Set()
  const expectedKeys = new Set()
  for (const hive of HIVES) {
    for (const appId of registeredAppIds()) {
      expectedHives.add(`${hive}|${appId}`)
      expectedKeys.add(`${hive}|${uninstallRegistryKey(appId)}`)
    }
  }
  const seen = new Set()
  for (const entry of registrations) {
    if (!isRecord(entry)) {
      problems.push('A registration record is not an object.')
      continue
    }
    const slot = `${entry.hive}|${entry.appId}`
    if (!expectedHives.has(slot)) {
      problems.push(`Unexpected registration slot ${slot}.`)
      continue
    }
    if (seen.has(slot)) {
      problems.push(`Duplicate registration record for ${slot}.`)
    }
    seen.add(slot)
    if (entry.key !== uninstallRegistryKey(entry.appId)) {
      problems.push(`Registry key ${entry.key} does not match app id ${entry.appId}.`)
    }
    const status = entry.status ?? 'unknown'
    if (status === 'unknown') {
      problems.push(...(entry.problems ?? [`Unreadable registration ${slot}.`]))
      continue
    }
    if (status !== 'present' && status !== 'absent') {
      problems.push(`Unknown registration status ${status} for ${slot}.`)
      continue
    }
    if (status === 'absent') {
      continue
    }
    const expectedName = expectedDisplayName(entry.appId, { forkDisplay })
    if (entry.displayName !== expectedName) {
      problems.push(
        `${slot} display name is ${entry.displayName}, expected ${expectedName}; ownership is unclear.`
      )
    }
    if (!isDedicatedInstallLocation(entry.installLocation)) {
      problems.push(`${slot} InstallLocation is not a dedicated install folder.`)
    }
    if (
      typeof entry.uninstallString !== 'string' ||
      !['', entry.hive === 'HKCU' ? ' /currentuser' : ' /allusers'].some(
        (suffix) =>
          entry.uninstallString.toLowerCase() ===
          `"${entry.installLocation}\\${UNINSTALLER_FILENAME}"${suffix}`.toLowerCase()
      )
    ) {
      problems.push(`${slot} UninstallString does not name its own InstallLocation.`)
    }
    const lane = releaseLane(entry.displayVersion)
    if (entry.appId === OFFICIAL_APP_ID && lane !== 'official') {
      problems.push(
        `${slot} official registration has a non-official version ${entry.displayVersion}.`
      )
    }
    if (entry.appId === FORK_APP_ID && !isForkBuildVersion(entry.displayVersion)) {
      problems.push(`${slot} fork registration has a non-fork version ${entry.displayVersion}.`)
    }
  }
  if (seen.size !== expectedHives.size) {
    problems.push('Registration inventory is incomplete: both hives and both app ids must be read.')
  }
  for (const key of expectedKeys) {
    if (!registrations.some((entry) => isRecord(entry) && `${entry.hive}|${entry.key}` === key)) {
      problems.push(`Registration key ${key} was not inventoried.`)
    }
  }
  const present = registrations.filter(
    (entry) => isRecord(entry) && (entry.status === 'present' || entry.status === 'unknown')
  )
  if (present.length > 1) {
    problems.push(
      'More than one installation registration is present or unreadable; resolve the twin before switching.'
    )
  }
  if (installDir) {
    if (!isDedicatedInstallLocation(installDir)) {
      problems.push('The running install directory is not a dedicated install folder.')
    }
    const matching = registrations.filter(
      (entry) =>
        isRecord(entry) &&
        entry.status === 'present' &&
        sameInstallLocation(entry.installLocation, installDir)
    )
    if (matching.length !== 1) {
      problems.push(
        `The running install directory ${installDir} must be owned by exactly one present registration.`
      )
    }
    for (const entry of present) {
      if (!sameInstallLocation(entry.installLocation, installDir)) {
        problems.push(
          `${entry.hive}|${entry.appId} owns a different install directory than the running client.`
        )
      }
    }
  }
  const identity = isRecord(runningIdentity) ? runningIdentity : {}
  if (identity.elevated === true && identity.requestedElevation !== true) {
    problems.push('An elevated installer cannot rewrite a per-user installation as this user.')
  }
  if (
    identity.userName &&
    identity.installUserName &&
    identity.userName !== identity.installUserName
  ) {
    problems.push('The running identity differs from the installation owner identity.')
  }
  return problems
}

/** Only an official or fork registration that owns the running install may be replaced. */
export function resolveReplacementSource(registrations, installDir) {
  const matches = (registrations ?? []).filter(
    (entry) =>
      isRecord(entry) &&
      entry.status === 'present' &&
      sameInstallLocation(entry.installLocation, installDir)
  )
  if (matches.length !== 1) {
    return null
  }
  const [entry] = matches
  if (!registeredAppIds().includes(entry.appId)) {
    return null
  }
  return {
    appId: entry.appId,
    hive: entry.hive,
    key: entry.key,
    installLocation: entry.installLocation,
    uninstallString: entry.uninstallString,
    displayName: entry.displayName,
    displayVersion: entry.displayVersion,
    lane: releaseLane(entry.displayVersion)
  }
}

export const REG_QUERY_VIEW = '/reg:64'
/** Registry values are read with reg.exe in the 64-bit view; a failed read is never "absent". */
export function registryQueryArgs(hive, key) {
  return ['query', `${hive}\\${key}`, REG_QUERY_VIEW]
}

export function parseRegistryQuery(stdout) {
  const values = {}
  for (const line of String(stdout).split(/\r?\n/)) {
    const match = /^\s{4}(\S.*?)\s{4}REG_(?:EXPAND_)?SZ\s{4}(.*)$/i.exec(line)
    if (match) {
      values[match[1].trim()] = match[2].trim()
    }
  }
  return values
}

/** Reads the PE VS_VERSION_INFO resource for the official product fields, without executing it. */
export function readPeVersionMetadata(bytes) {
  const buffer = Buffer.from(bytes)
  const text = buffer.toString('utf16le')
  const pick = (key) => {
    const index = text.indexOf(key)
    if (index === -1) {
      return null
    }
    const start = index + key.length
    const tail = text.slice(start, start + 256)
    const value = tail.split('\0').find((part) => part.length > 0) ?? ''
    return value.slice(0, 64)
  }
  return {
    companyName: pick('CompanyName'),
    productName: pick('ProductName'),
    fileVersion: pick('FileVersion'),
    productVersion: pick('ProductVersion')
  }
}
