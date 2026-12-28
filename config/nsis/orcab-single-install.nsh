; The assisted installer is per-user. Reject elevation and a machine-owned install.
!include "LogicLib.nsh"
!define ORCAB_RECOVERY_EXE "orcab-recovery.exe"
!define ORCAB_OFFICIAL_GUID "2b325ec9-0ed1-575f-ad70-e08307aee879"

!macro ORCAB_RECOVERY_ROOT OUT
  StrCpy ${OUT} "$LOCALAPPDATA\Programs\OrcabRecovery"
!macroend

!macro ORCAB_CANCEL_PREFLIGHT
  ${if} ${FileExists} "$PLUGINSDIR\${ORCAB_RECOVERY_EXE}"
    System::Call 'kernel32::GetCurrentProcessId() i .R7'
    nsExec::Exec '"$PLUGINSDIR\${ORCAB_RECOVERY_EXE}" cancel-install --installer "$EXEPATH" --version "${VERSION}" --session "$PLUGINSDIR" --installer-pid "$R7"'
    Pop $R8
  ${endIf}
!macroend

Function .onInstFailed
  !insertmacro ORCAB_CANCEL_PREFLIGHT
FunctionEnd

!macro ORCAB_STOP_INSTALL
  !insertmacro ORCAB_CANCEL_PREFLIGHT
  SetErrorLevel 2
  MessageBox MB_OK|MB_ICONSTOP "Orcab could not verify ownership, offline backup or recovery state. Installation stopped." /SD IDOK
  Quit
!macroend

!macro ORCAB_RECOVERY_COMMAND MODE
  System::Call 'kernel32::GetCurrentProcessId() i .R7'
  nsExec::Exec '"$PLUGINSDIR\${ORCAB_RECOVERY_EXE}" ${MODE} --install-dir "$INSTDIR" --installer "$EXEPATH" --version "${VERSION}" --session "$PLUGINSDIR" --installer-pid "$R7"'
  Pop $R8
  ${if} $R8 != "0"
    !insertmacro ORCAB_STOP_INSTALL
  ${endIf}
!macroend

!macro ORCAB_SINGLE_INSTALL_CHECK
  !ifdef ORCAB_INSTALLER_BRANDING
    ${if} ${UAC_IsInnerInstance}
    ${orIf} ${UAC_IsAdmin}
      !insertmacro ORCAB_STOP_INSTALL
    ${endIf}
    Push $R0
    !insertmacro GetDParameter $R0
    ${if} $R0 == ""
    ${andIf} $orcaPreviousInstallDir == ""
      ReadRegStr $R0 HKCU "Software\${ORCAB_OFFICIAL_GUID}" InstallLocation
      ${if} $R0 != ""
        StrCpy $INSTDIR $R0
        StrCpy $orcaTrustedDir $R0
      ${endIf}
    ${endIf}
    Pop $R0
    ClearErrors
  !endif
!macroend

; customCheckAppRunning is the common section boundary for manual, silent and update installs.
!macro ORCAB_VERIFY_FINAL_INSTALL_DIR
  !ifdef ORCAB_INSTALLER_BRANDING
    !ifndef BUILD_UNINSTALLER
      Push $R8
      Push $R9
      ClearErrors
      File "/oname=$PLUGINSDIR\${ORCAB_RECOVERY_EXE}" "${ORCAB_RECOVERY_PAYLOAD}"
      ${if} ${Errors}
        !insertmacro ORCAB_STOP_INSTALL
      ${endIf}
      !insertmacro ORCAB_RECOVERY_COMMAND self-check
      !insertmacro ORCAB_RECOVERY_COMMAND preflight
      !insertmacro ORCAB_RECOVERY_ROOT $R9
      ; A previous-fork recovery runs the installed tool, which must stay in place while in use.
      ${ifNot} ${FileExists} "$R9\switch-guard.json"
        ClearErrors
        System::Call 'kernel32::CopyFileW(w "$PLUGINSDIR\${ORCAB_RECOVERY_EXE}", w "$R9\${ORCAB_RECOVERY_EXE}.new", i 0) i .R8'
        ${if} $R8 == 0
          !insertmacro ORCAB_STOP_INSTALL
        ${endIf}
        System::Call 'kernel32::MoveFileExW(w "$R9\${ORCAB_RECOVERY_EXE}.new", w "$R9\${ORCAB_RECOVERY_EXE}", i 9) i .R8'
        ${if} $R8 == 0
          !insertmacro ORCAB_STOP_INSTALL
        ${endIf}
      ${endIf}
      !insertmacro ORCAB_RECOVERY_COMMAND verify-install-dir
      Pop $R9
      Pop $R8
    !endif
  !endif
!macroend
