Unicode true
Name "Whaleops"
OutFile "${OUTPUT}/Whaleops.exe"
Icon "${ICON}"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
Section
  SetOutPath "$EXEDIR"
  Exec '"$EXEDIR\node.exe" "$EXEDIR\launcher.mjs"'
SectionEnd
