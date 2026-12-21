!macro tunaBotAdoptLegacyShortcutsIn ROOT CONTEXT
  ReadRegStr $R8 ${ROOT} "${INSTALL_REGISTRY_KEY}" ShortcutName
  ${if} $R8 == "ReactBot"
    SetShellVarContext ${CONTEXT}
    ${if} ${FileExists} "$DESKTOP\ReactBot.lnk"
    ${andIfNot} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      Rename "$DESKTOP\ReactBot.lnk" "$DESKTOP\${SHORTCUT_NAME}.lnk"
    ${endIf}
    ${if} ${FileExists} "$SMPROGRAMS\ReactBot.lnk"
    ${andIfNot} ${FileExists} "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
      Rename "$SMPROGRAMS\ReactBot.lnk" "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    ${endIf}
    ClearErrors
    WriteRegStr ${ROOT} "${INSTALL_REGISTRY_KEY}" ShortcutName "${SHORTCUT_NAME}"
    ClearErrors
  ${endIf}
!macroend

!macro tunaBotRestoreShellContext
  ${if} $installMode == "all"
    SetShellVarContext all
  ${else}
    SetShellVarContext current
  ${endIf}
!macroend

!macro customInit
  !insertmacro tunaBotAdoptLegacyShortcutsIn HKLM all
  !insertmacro tunaBotAdoptLegacyShortcutsIn HKCU current
  !insertmacro tunaBotRestoreShellContext
!macroend

!macro tunaBotRetargetShortcut LINK
  ${if} ${FileExists} "${LINK}"
    CreateShortCut "${LINK}" "$appExe" "" "$appExe" 0
    ClearErrors
    WinShell::SetLnkAUMI "${LINK}" "${APP_ID}"
  ${endIf}
!macroend

!macro customInstall
  !insertmacro tunaBotRetargetShortcut "$newDesktopLink"
  !insertmacro tunaBotRetargetShortcut "$newStartMenuLink"
!macroend
