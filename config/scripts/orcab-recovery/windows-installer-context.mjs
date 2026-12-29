import { win32 } from 'node:path'
import { INSTALL_GUID, uninstallRegistryKey } from './windows-install-registry.mjs'

export const INSTALLER_SCOPE_ERROR =
  'Orcab must run as the signed-in Windows user without elevation.'

export function quote(value) {
  return `'${value.replaceAll("'", "''")}'`
}

export async function readInstallRegistration({ hive, appId, sessionOwner, execute }) {
  const root = hive === 'HKCU' ? 'CurrentUser' : 'LocalMachine'
  const result = await execute(
    [
      `$base=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::${
        root
      }, [Microsoft.Win32.RegistryView]::Registry64)`,
      `$location=$base.OpenSubKey(${quote(`Software\\${INSTALL_GUID[appId]}`)})`,
      `$uninstall=$base.OpenSubKey(${quote(uninstallRegistryKey(appId))})`,
      '$id=[Security.Principal.WindowsIdentity]::GetCurrent()',
      '$elevated=([Security.Principal.WindowsPrincipal]::new($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
      '$values=@{Elevated=$elevated}',
      "if($id.IsSystem -or !$id.IsAuthenticated -or $id.Groups.Contains([Security.Principal.SecurityIdentifier]'S-1-5-6')){$values.Elevated=$null; $values | ConvertTo-Json -Compress; exit 0}",
      ...(sessionOwner
        ? [
            'if($elevated){',
            "$policy=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64).OpenSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System')",
            "if($policy -and $policy.GetValueKind('EnableLUA') -eq 'DWord' -and $policy.GetValue('EnableLUA') -eq 0){",
            '$values.UacDisabled=$true',
            `$owner=[Security.Principal.NTAccount]::new(${quote(sessionOwner)}).Translate([Security.Principal.SecurityIdentifier])`,
            '$values.SessionOwnerMatches=$id.User.Equals($owner)',
            '}}'
          ]
        : []),
      'if(!$location -and !$uninstall){$values.Absent=$true; $values | ConvertTo-Json -Compress; exit 0}',
      'if(!$location -or !$uninstall){throw "Incomplete registration"}',
      "foreach($name in @('DisplayName','DisplayVersion','UninstallString','Publisher')){$values[$name]=$uninstall.GetValue($name)}",
      "$values.InstallLocation=$location.GetValue('InstallLocation')",
      '$values | ConvertTo-Json -Compress'
    ].join('; ')
  )
  if (result.code !== 0) {
    return { values: {}, readError: result.stderr || 'Registry read failed.' }
  }
  try {
    const values = JSON.parse(result.stdout)
    if (
      values?.Elevated !== false &&
      !(
        sessionOwner &&
        values?.Elevated === true &&
        values.UacDisabled === true &&
        values.SessionOwnerMatches === true
      )
    ) {
      return { values: {}, readError: INSTALLER_SCOPE_ERROR }
    }
    if (values.Absent === true) {
      return { values: {}, readError: null }
    }
    if (!values.InstallLocation) {
      throw new Error('Unresolved install location.')
    }
    return { values, readError: null }
  } catch (error) {
    return { values: {}, readError: error.message }
  }
}

const CURRENT_PROCESS_TOKEN = 0xffff_ffff_ffff_fffcn
const TOKEN_ELEVATION_TYPE = 18
const TOKEN_WITHOUT_LINKED_TOKEN = 1
const CURRENT_SESSION = 0xffffffff
const WTS_USER_NAME = 5
const WTS_DOMAIN_NAME = 7

export async function readWindowsInstallerContext(runProcess) {
  const { dlopen, toArrayBuffer } = await import('bun:ffi')
  const kernel = dlopen('kernel32.dll', {
    GetSystemDirectoryW: { args: ['ptr', 'u32'], returns: 'u32' }
  })
  const buffer = Buffer.alloc(32768 * 2)
  let length
  try {
    length = kernel.symbols.GetSystemDirectoryW(buffer, buffer.length / 2)
  } finally {
    kernel.close()
  }
  if (length === 0 || length >= buffer.length / 2) {
    throw new Error('Unable to resolve the Windows system directory.')
  }
  const systemDirectory = buffer.toString('utf16le', 0, length * 2)
  let sessionOwner = null
  try {
    sessionOwner = readSessionOwner(dlopen, toArrayBuffer, systemDirectory)
  } catch {
    // Unavailable session evidence only disables the full-token exception.
  }
  function exec(program, args, options) {
    if (program !== 'powershell.exe') {
      return runProcess(program, args, options)
    }
    const directory = win32.join(systemDirectory, 'WindowsPowerShell', 'v1.0')
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath')
    )
    env.PSModulePath = win32.join(directory, 'Modules')
    return runProcess(win32.join(directory, program), args, { ...options, env })
  }
  return { sessionOwner, exec }
}

function readSessionOwner(dlopen, toArrayBuffer, systemDirectory) {
  const token = dlopen(`${systemDirectory}\\advapi32.dll`, {
    GetTokenInformation: { args: ['u64', 'i32', 'ptr', 'u32', 'ptr'], returns: 'i32' }
  })
  const elevation = new Uint32Array(1)
  const returned = new Uint32Array(1)
  try {
    const read = token.symbols.GetTokenInformation(
      CURRENT_PROCESS_TOKEN,
      TOKEN_ELEVATION_TYPE,
      elevation,
      elevation.byteLength,
      returned
    )
    if (!read || elevation[0] !== TOKEN_WITHOUT_LINKED_TOKEN) {
      return null
    }
  } finally {
    token.close()
  }
  const session = dlopen(`${systemDirectory}\\wtsapi32.dll`, {
    WTSQuerySessionInformationW: { args: ['u64', 'u32', 'i32', 'ptr', 'ptr'], returns: 'i32' },
    WTSFreeMemory: { args: ['ptr'], returns: 'void' }
  })
  function read(infoClass) {
    const data = new BigUint64Array(1)
    const bytes = new Uint32Array(1)
    if (!session.symbols.WTSQuerySessionInformationW(0n, CURRENT_SESSION, infoClass, data, bytes)) {
      return null
    }
    const address = Number(data[0])
    try {
      if (!address || bytes[0] < 4 || bytes[0] > 2048 || bytes[0] % 2 !== 0) {
        return null
      }
      const name = Buffer.from(toArrayBuffer(address, 0, bytes[0])).toString('utf16le')
      return name.endsWith('\0') ? name.slice(0, -1) : null
    } finally {
      session.symbols.WTSFreeMemory(address)
    }
  }
  try {
    const user = read(WTS_USER_NAME)
    const domain = read(WTS_DOMAIN_NAME)
    return user && domain ? `${domain}\\${user}` : null
  } finally {
    session.close()
  }
}
