Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"

Name "Backseat Movies"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Backseat Movies"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${PRODUCT_VERSION}"
VIAddVersionKey "ProductName" "Backseat Movies"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "FileDescription" "Backseat Movies Setup"
VIAddVersionKey "LegalCopyright" "Backseat Movies contributors"
!define MUI_ICON "${APP_ICON}"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\org.backseatmovies.desktop"

!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Backseat Movies requires 64-bit Windows on an x64 processor."
    Abort
  ${EndIf}
FunctionEnd

Section "Backseat Movies"
  SetShellVarContext current
  SetOutPath "$INSTDIR\app"
  File /r "${PAYLOAD}/*"
  File /oname=BackseatMovies.ico "${APP_ICON}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\Backseat Movies.lnk" "$INSTDIR\app\Backseat Movies.exe" "" "$INSTDIR\app\BackseatMovies.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Backseat Movies"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Backseat Movies contributors"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Backseat Movies.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  RMDir /r "$INSTDIR\app"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
