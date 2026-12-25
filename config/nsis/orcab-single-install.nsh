; Single-install Orcab replacement. The official com.stablyai.orca and the fork's
; com.wojzj57.orca have different uninstall keys, so electron-builder's uninstallOldVersion
; cannot see the other identity. Never stack into one directory, never rely on /D alone and
; never call a foreign uninstaller by name: the independent recovery entry owns the switch.
; The trusted preflight executable is carried inside this installer and extracted to a durable
; program folder by macro ORCAB_EXTRACT_RECOVERY_ENTRY (installer script's customFiles_/customInit
; wiring), BEFORE any old-version stop, uninstall or file rewrite.

!define ORCAB_OFFICIAL_APP_ID "com.stablyai.orca"
!define ORCAB_FORK_APP_ID "com.wojzj57.orca"
!define ORCAB_UNINSTALL_ROOT "Software\Microsoft\Windows\CurrentVersion\Uninstall\"
!define ORCAB_HKCU 0x80000001
!define ORCAB_HKLM 0x80000002
!define ORCAB_KEY_READ_64 0x20119
!define ORCAB_ERROR_FILE_NOT_FOUND 2
!define ORCAB_RECOVERY_DIR_NAME "OrcabRecovery"
!define ORCAB_RECOVERY_EXE "orcab-recovery.exe"
!define ORCAB_RECOVERY_STATE "recovery-state.json"
!define ORCAB_REGISTRY_GUARD_FILE "registration-guard.json"

; Set ORCAB_INSTALLER_BRANDING to build one installer pair from one source. Fork packaging
; exports it with ORCA_FORK_RELEASE=1; official and dev builds leave it undefined.
!ifdef ORCAB_INSTALLER_BRANDING
  !define ORCAB_PRODUCT_NAME "Orcab"
!else
  !define ORCAB_PRODUCT_NAME "Orca"
!endif

; The durable recovery program root is outside the client install dir, user data and updater cache.
; Per-user installs use %LOCALAPPDATA%\Programs; per-machine installs use %ProgramFiles%.
!macro ORCAB_RECOVERY_ROOT OUT
  ${if} $installMode == "all"
    StrCpy ${OUT} "$PROGRAMFILES\${ORCAB_RECOVERY_DIR_NAME}"
  ${else}
    StrCpy ${OUT} "$LOCALAPPDATA\Programs\${ORCAB_RECOVERY_DIR_NAME}"
  ${endIf}
!macroend

; A failed registry read counts as present: no destructive step may follow an unknown state.
!macro ORCAB_CHECK_ONE_IDENTITY HKEY KEY OUT
  System::Call 'advapi32::RegOpenKeyEx(p ${HKEY}, t "${KEY}", i 0, i ${ORCAB_KEY_READ_64}, *p .R6) i .R7'
  ${if} $R7 == 0
    System::Call 'advapi32::RegCloseKey(p R6)'
    IntOp ${OUT} ${OUT} + 1
  ${elseIf} $R7 != ${ORCAB_ERROR_FILE_NOT_FOUND}
    IntOp ${OUT} ${OUT} + 1
  ${endIf}
!macroend

; OUT: the number of present/unreadable registrations in either hive and either identity.
!macro ORCAB_COUNT_REGISTRATIONS OUT
  StrCpy ${OUT} 0
  !insertmacro ORCAB_CHECK_ONE_IDENTITY ${ORCAB_HKCU} "${ORCAB_UNINSTALL_ROOT}${ORCAB_OFFICIAL_APP_ID}" ${OUT}
  !insertmacro ORCAB_CHECK_ONE_IDENTITY ${ORCAB_HKLM} "${ORCAB_UNINSTALL_ROOT}${ORCAB_OFFICIAL_APP_ID}" ${OUT}
  !insertmacro ORCAB_CHECK_ONE_IDENTITY ${ORCAB_HKCU} "${ORCAB_UNINSTALL_ROOT}${ORCAB_FORK_APP_ID}" ${OUT}
  !insertmacro ORCAB_CHECK_ONE_IDENTITY ${ORCAB_HKLM} "${ORCAB_UNINSTALL_ROOT}${ORCAB_FORK_APP_ID}" ${OUT}
!macroend

; The preflight writes an exact, verified guard after the backup is persistent. A missing,
; malformed or mismatched guard refuses the switch; user confirmation never overrides this.
!macro ORCAB_READ_REGISTRATION_GUARD OUT
  StrCpy ${OUT} "missing"
  !insertmacro ORCAB_RECOVERY_ROOT $R9
  ClearErrors
  FileOpen $R4 "$R9\${ORCAB_REGISTRY_GUARD_FILE}" r
  ${if} ${Errors}
    ClearErrors
  ${else}
    FileRead $R4 $R5
    FileClose $R4
    ${if} $R5 == "${APP_ID}|${PRODUCT_NAME}|${ORCAB_PRODUCT_NAME}$\n"
      StrCpy ${OUT} "verified"
    ${else}
      StrCpy ${OUT} "mismatch"
    ${endIf}
  ${endif}
!macroend

; Extract the trusted preflight payload from THIS installer (not extraResources, not a temp dir).
; Only a previously verified executable is replaced; a failed extraction leaves the old entry.
!macro ORCAB_EXTRACT_RECOVERY_ENTRY
  !ifndef BUILD_UNINSTALLER
    !insertmacro ORCAB_RECOVERY_ROOT $R9
    CreateDirectory "$R9"
    ClearErrors
    File "/oname=$R9\${ORCAB_RECOVERY_EXE}.staged" "${ORCAB_RECOVERY_PAYLOAD}"
    ${if} ${Errors}
      MessageBox MB_OK|MB_ICONSTOP "Orcab Recovery preflight payload could not be extracted; refusing to change the installation."
      Abort
    ${endIf}
    nsExec::Exec '"$R9\${ORCAB_RECOVERY_EXE}.staged" self-check'
    Pop $R8
    ${if} $R8 != 0
      Delete "$R9\${ORCAB_RECOVERY_EXE}.staged"
      MessageBox MB_OK|MB_ICONSTOP "Orcab Recovery self-check failed; refusing to change the installation."
      Abort
    ${endif}
    ; Preserve the last known-good entry on upgrades: publish only after the staged self-check.
    Delete "$R9\${ORCAB_RECOVERY_EXE}.previous"
    Rename "$R9\${ORCAB_RECOVERY_EXE}" "$R9\${ORCAB_RECOVERY_EXE}.previous"
    Rename "$R9\${ORCAB_RECOVERY_EXE}.staged" "$R9\${ORCAB_RECOVERY_EXE}"
  !endif
!macroend

; Run the built-in preflight: real registry/process ownership, offline packages, quiescence,
; consistent backup, persisted state and a guard file. A nonzero exit cancels with compensation
; through the entry's cancel command; no client file has been touched at this point.
!macro ORCAB_RUN_RECOVERY_PREFLIGHT
  !ifndef BUILD_UNINSTALLER
    !insertmacro ORCAB_RECOVERY_ROOT $R9
    nsExec::Exec '"$R9\${ORCAB_RECOVERY_EXE}" preflight --target ${ORCAB_PREFLIGHT_TARGET}'
    Pop $R8
    ${if} $R8 != 0
      nsExec::Exec '"$R9\${ORCAB_RECOVERY_EXE}" cancel'
      Pop $R7
      MessageBox MB_OK|MB_ICONSTOP "Orcab Recovery preflight refused the switch; the original installation is unchanged."
      Abort
    ${endif}
  !endif
!macroend

; Only the currently installed identity may remain registered after a switch. This installer
; never writes or deletes the other identity's key: the recovery entry's transaction does so
; after it has verified the offline rollback packages and a recovery point.
!macro ORCAB_SINGLE_INSTALL_CHECK
  !insertmacro ORCAB_EXTRACT_RECOVERY_ENTRY
  !insertmacro ORCAB_COUNT_REGISTRATIONS $R7
  ${if} $R7 > 1
    !insertmacro ORCAB_READ_REGISTRATION_GUARD $R8
    ${if} $R8 != "verified"
      MessageBox MB_OK|MB_ICONSTOP "More than one Orca/Orcab installation is registered. Refusing to replace files; use Orcab Recovery to resolve the registrations offline."
      Abort
    ${endIf}
  ${endIf}
  !insertmacro ORCAB_RUN_RECOVERY_PREFLIGHT
!macroend
