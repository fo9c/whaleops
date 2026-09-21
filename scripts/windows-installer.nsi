Unicode true
!include "MUI2.nsh"
Name "Whaleops"
OutFile "${OUTPUT}/Whaleops-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Whaleops"
InstallDirRegKey HKCU "Software\Whaleops" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Whaleops.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Section "Whaleops"
  IfFileExists "$INSTDIR\node.exe" 0 +2
  ExecWait '"$INSTDIR\node.exe" "$INSTDIR\launcher.mjs" --stop'
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}/*"
  CreateShortcut "$DESKTOP\Whaleops.lnk" "$INSTDIR\Whaleops.exe"
  CreateDirectory "$SMPROGRAMS\Whaleops"
  CreateShortcut "$SMPROGRAMS\Whaleops\Whaleops.lnk" "$INSTDIR\Whaleops.exe"
  CreateShortcut "$SMPROGRAMS\Whaleops\停止服务.lnk" "$INSTDIR\node.exe" '"$INSTDIR\launcher.mjs" --stop'
  WriteRegStr HKCU "Software\Whaleops" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Whaleops" "DisplayName" "Whaleops"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Whaleops" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  ExecWait '"$INSTDIR\node.exe" "$INSTDIR\launcher.mjs" --stop'
  Delete "$DESKTOP\Whaleops.lnk"
  RMDir /r "$SMPROGRAMS\Whaleops"
  Delete "$INSTDIR\Whaleops.exe"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\launcher.mjs"
  Delete "$INSTDIR\start-whaleops.cmd"
  Delete "$INSTDIR\start-whaleops.vbs"
  Delete "$INSTDIR\README.txt"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\web"
  RMDir /r "$INSTDIR\browser"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Whaleops"
  DeleteRegKey HKCU "Software\Whaleops"
  ; Never remove APPDATA: it contains customer databases, credits and media.
SectionEnd
