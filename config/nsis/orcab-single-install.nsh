; The assisted installer is per-user. Verify the signed-in user before replacing an install.
!include "LogicLib.nsh"
!define ORCAB_RECOVERY_EXE "orcab-recovery.exe"
!define ORCAB_OFFICIAL_GUID "2b325ec9-0ed1-575f-ad70-e08307aee879"
!ifdef APP_64_UNPACKED_SIZE
  !define ORCAB_UNPACKED_KIB '--unpacked-kib "${APP_64_UNPACKED_SIZE}"'
!else
  !define ORCAB_UNPACKED_KIB ""
!endif

Var /GLOBAL orcabPreservedStartMenuLink
Var /GLOBAL orcabPreservedDesktopLink

!macro ORCAB_RECOVERY_ROOT OUT
  StrCpy ${OUT} "$LOCALAPPDATA\Programs\OrcabRecovery"
!macroend

!macro ORCAB_CANCEL_PREFLIGHT
  ${if} $PLUGINSDIR != ""
  ${andIf} ${FileExists} "$PLUGINSDIR\${ORCAB_RECOVERY_EXE}"
    System::Call 'kernel32::GetCurrentProcessId() i .R7'
    nsExec::Exec '"$PLUGINSDIR\${ORCAB_RECOVERY_EXE}" cancel-install --installer "$EXEPATH" --version "${VERSION}" --session "$PLUGINSDIR" --installer-pid "$R7"'
    Pop $R8
  ${endIf}
!macroend

Function .onInstFailed
  !insertmacro ORCAB_CANCEL_PREFLIGHT
FunctionEnd

!macro ORCAB_STOP_INSTALL REASON
  !insertmacro ORCAB_CANCEL_PREFLIGHT
  SetErrorLevel 2
  ${ifNot} ${Silent}
    MessageBox MB_OK|MB_ICONSTOP "${REASON}$\r$\nInstallation stopped." /SD IDOK
  ${endIf}
  Quit
!macroend

!macro ORCAB_RECOVERY_COMMAND MODE
  Push $R6
  System::Call 'kernel32::GetCurrentProcessId() i .R7'
  nsExec::ExecToStack '"$PLUGINSDIR\${ORCAB_RECOVERY_EXE}" ${MODE} --install-dir "$INSTDIR" --installer "$EXEPATH" --version "${VERSION}" --session "$PLUGINSDIR" --installer-pid "$R7" --nsis 1 ${ORCAB_UNPACKED_KIB}'
  Pop $R8
  Pop $R6
  ${if} $R8 != "0"
    !insertmacro ORCAB_STOP_INSTALL "Orcab recovery failed during ${MODE}.$\r$\n$R6"
  ${endIf}
  Pop $R6
!macroend

!macro ORCAB_SINGLE_INSTALL_CHECK
  !ifdef ORCAB_INSTALLER_BRANDING
    ${if} ${isDeleteAppData}
      !insertmacro ORCAB_STOP_INSTALL "Orcab cannot delete user data during installation."
    ${endIf}
    ${if} ${UAC_IsInnerInstance}
      !insertmacro ORCAB_STOP_INSTALL "Run the Orcab installer without administrator elevation."
    ${elseIf} ${UAC_IsAdmin}
      Push $R0
      ClearErrors
      ReadRegDWORD $R0 HKLM "Software\Microsoft\Windows\CurrentVersion\Policies\System" "EnableLUA"
      ${if} ${Errors}
      ${orIf} $R0 != 0
        !insertmacro ORCAB_STOP_INSTALL "Run the Orcab installer without administrator elevation."
      ${endIf}
      Pop $R0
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

!macro ORCAB_PRESERVE_FOREIGN_SHORTCUT OLD NEW PRESERVED
  ${if} ${OLD} != ${NEW}
  ${andIf} ${FileExists} "${OLD}"
    !insertmacro ORCA_READ_SHORTCUT_TARGET ${OLD} $R4
    ${if} $R4 != "$appExe"
      StrCpy ${OLD} "${NEW}"
      StrCpy ${PRESERVED} "1"
    ${endIf}
  ${endIf}
!macroend

; Both brands used Orca.lnk. Only migrate a shortcut that belongs to the fork being replaced.
!macro ORCAB_PRESERVE_COMPANION_SHORTCUTS
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  ReadRegStr $R0 HKCU "Software\${ORCAB_OFFICIAL_GUID}" InstallLocation
  ${if} $R0 != ""
  ${andIf} $orcaPreviousInstallDir != ""
  ${andIf} $oldShortcutName == "Orca"
    !insertmacro ORCAB_PRESERVE_FOREIGN_SHORTCUT $oldStartMenuLink $newStartMenuLink $orcabPreservedStartMenuLink
    !insertmacro ORCAB_PRESERVE_FOREIGN_SHORTCUT $oldDesktopLink $newDesktopLink $orcabPreservedDesktopLink
    ${if} $orcabPreservedStartMenuLink == "1"
    ${orIf} $orcabPreservedDesktopLink == "1"
      !ifdef allowToChangeInstallationDirectory
        ${ifNot} ${isUpdated}
          !insertmacro ORCAB_STOP_INSTALL "The old uninstaller cannot preserve the existing Orca shortcuts."
        ${endIf}
      !endif
      ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" KeepShortcuts
      ${if} $R0 != "true"
      ${orIfNot} ${FileExists} "$appExe"
        !insertmacro ORCAB_STOP_INSTALL "The old uninstaller cannot preserve the existing Orca shortcuts."
      ${endIf}
    ${endIf}
  ${endIf}
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  ClearErrors
!macroend

; customCheckAppRunning is the common section boundary for manual, silent and update installs.
!macro ORCAB_VERIFY_FINAL_INSTALL_DIR
  !ifdef ORCAB_INSTALLER_BRANDING
    !ifndef BUILD_UNINSTALLER
      ${if} $installMode != "CurrentUser"
        !insertmacro ORCAB_STOP_INSTALL "Orcab supports current-user installations only."
      ${endIf}
      Push $R8
      Push $R9
      ClearErrors
      File "/oname=$PLUGINSDIR\${ORCAB_RECOVERY_EXE}" "${ORCAB_RECOVERY_PAYLOAD}"
      ${if} ${Errors}
        !insertmacro ORCAB_STOP_INSTALL "Orcab could not extract its recovery tool."
      ${endIf}
      !insertmacro ORCAB_RECOVERY_COMMAND self-check
      !insertmacro ORCAB_RECOVERY_COMMAND preflight
      !insertmacro ORCAB_PRESERVE_COMPANION_SHORTCUTS
      !insertmacro ORCAB_RECOVERY_ROOT $R9
      ; A previous-fork recovery runs the installed tool, which must stay in place while in use.
      ${ifNot} ${FileExists} "$R9\switch-guard.json"
        ClearErrors
        System::Call 'kernel32::CopyFileW(w "$PLUGINSDIR\${ORCAB_RECOVERY_EXE}", w "$R9\${ORCAB_RECOVERY_EXE}.new", i 0) i .R8'
        ${if} $R8 == 0
          !insertmacro ORCAB_STOP_INSTALL "Orcab could not copy its recovery tool."
        ${endIf}
        System::Call 'kernel32::MoveFileExW(w "$R9\${ORCAB_RECOVERY_EXE}.new", w "$R9\${ORCAB_RECOVERY_EXE}", i 9) i .R8'
        ${if} $R8 == 0
          !insertmacro ORCAB_STOP_INSTALL "Orcab could not replace its recovery tool."
        ${endIf}
      ${endIf}
      !insertmacro ORCAB_RECOVERY_COMMAND verify-install-dir
      Pop $R9
      Pop $R8
    !endif
  !endif
!macroend
