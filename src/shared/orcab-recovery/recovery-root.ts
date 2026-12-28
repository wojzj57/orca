// Single source of truth for the independent recovery root shared by the desktop startup and
// the offline recovery program. Never resolves under userData, .orca home or the install dir.
// No node imports: shared enters the web build graph.

export const ORCAB_RECOVERY_ROOT_NAME = 'OrcabRecovery'
export const ORCAB_INSTALL_MODE_ENV = 'ORCAB_INSTALL_MODE'
export const ORCAB_INSTALL_DIR_ENV = 'ORCAB_INSTALL_DIR'

export type OrcabRecoveryRootEnv = {
  [key: string]: string | undefined
  LOCALAPPDATA?: string
  APPDATA?: string
  USERPROFILE?: string
  ProgramFiles?: string
  ORCAB_INSTALL_MODE?: string
  ORCAB_INSTALL_DIR?: string
}

function joinWindowsPath(base: string, name: string): string {
  return `${base.replace(/[\\/]+$/, '')}\\${name}`
}

/** Matches ORCAB_RECOVERY_ROOT in the NSIS single-install include for both install modes. */
export function resolveOrcabRecoveryRoot(env: OrcabRecoveryRootEnv): string | null {
  const perMachine = env.ORCAB_INSTALL_MODE === 'all'
  const base = perMachine ? env.ProgramFiles : env.LOCALAPPDATA
  if (!base) {
    return null
  }
  return joinWindowsPath(
    perMachine ? base : joinWindowsPath(base, 'Programs'),
    ORCAB_RECOVERY_ROOT_NAME
  )
}
