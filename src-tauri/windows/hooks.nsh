!macro NSIS_HOOK_PREUNINSTALL
  ; Tauri's default Section Uninstall invokes NSIS_HOOK_PREUNINSTALL BEFORE CheckIfAppIsRunning,
  ; and CheckIfAppIsRunning terminates the running app via TerminateProcess (hard kill, bypassing restore_on_exit).
  ; Close the running app first so its single-instance mutex is released, then run `--restore` before files are deleted.
  !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" +3 0
    MessageBox MB_ICONSTOP|MB_OK "Cannot find ${MAINBINARYNAME}.exe to restore system settings before uninstall.$\r$\nUninstall has been aborted so existing files are kept.$\r$\nPlease reinstall/repair the app or restore display/microphone settings manually before retrying." /SD IDOK
    Abort
  Push $0
  nsExec::ExecToLog '"$INSTDIR\${MAINBINARYNAME}.exe" --restore'
  Pop $0
  StrCmp $0 "0" +4 0
    MessageBox MB_ICONSTOP|MB_OK "System settings restore did not complete cleanly (code: $0).$\r$\nUninstall has been aborted before removing files.$\r$\nPlease check device/permission status or restore manually, then retry." /SD IDOK
    Pop $0
    Abort
  Pop $0
!macroend
