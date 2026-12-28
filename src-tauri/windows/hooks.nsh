!macro NSIS_HOOK_PREUNINSTALL
  IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" 0 +2
    nsExec::ExecToLog '"$INSTDIR\${MAINBINARYNAME}.exe" --restore'
!macroend
