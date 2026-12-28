!macro NSIS_HOOK_PREUNINSTALL
  ; Tauri's default Section Uninstall invokes NSIS_HOOK_PREUNINSTALL BEFORE CheckIfAppIsRunning,
  ; and CheckIfAppIsRunning terminates the running app via TerminateProcess (hard kill, bypassing restore_on_exit).
  ; Close the running app first so its single-instance mutex is released, then run `--restore` before files are deleted.
  !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" 0 +2
    nsExec::ExecToLog '"$INSTDIR\${MAINBINARYNAME}.exe" --restore'
!macroend
