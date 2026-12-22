; Registers Vanta with Windows as a web browser, so it appears in Settings > Apps > Default apps
; and can be picked as the default for web links and web files. Per-user (SHCTX = HKCU here).

!macro customInstall
  ; What Windows runs for a link or file handed to Vanta.
  WriteRegStr SHCTX "Software\Classes\VantaHTML" "" "Vanta HTML Document"
  WriteRegStr SHCTX "Software\Classes\VantaHTML" "FriendlyTypeName" "Vanta HTML Document"
  WriteRegStr SHCTX "Software\Classes\VantaHTML\Application" "ApplicationName" "Vanta"
  WriteRegStr SHCTX "Software\Classes\VantaHTML\Application" "ApplicationDescription" "A fast, private browser"
  WriteRegStr SHCTX "Software\Classes\VantaHTML\Application" "ApplicationIcon" "$appExe,0"
  WriteRegStr SHCTX "Software\Classes\VantaHTML\Application" "ApplicationCompany" "Vanta"
  WriteRegStr SHCTX "Software\Classes\VantaHTML\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "Software\Classes\VantaHTML\shell\open\command" "" '"$appExe" "%1"'

  ; The browser entry and what it can handle.
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta" "" "Vanta"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\shell\open\command" "" '"$appExe"'
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities" "ApplicationName" "Vanta"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities" "ApplicationDescription" "A fast, private browser"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities" "ApplicationIcon" "$appExe,0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\StartMenu" "StartMenuInternet" "Vanta"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\URLAssociations" "http" "VantaHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\URLAssociations" "https" "VantaHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\FileAssociations" ".htm" "VantaHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\FileAssociations" ".html" "VantaHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\FileAssociations" ".shtml" "VantaHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\FileAssociations" ".xhtml" "VantaHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\FileAssociations" ".svg" "VantaHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\Vanta\Capabilities\FileAssociations" ".pdf" "VantaHTML"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Vanta" "Software\Clients\StartMenuInternet\Vanta\Capabilities"

  ; "Open with" lists for these file types.
  WriteRegStr SHCTX "Software\Classes\.htm\OpenWithProgids" "VantaHTML" ""
  WriteRegStr SHCTX "Software\Classes\.html\OpenWithProgids" "VantaHTML" ""
  WriteRegStr SHCTX "Software\Classes\.pdf\OpenWithProgids" "VantaHTML" ""

  ; Tell Explorer the associations changed.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  ; An update (or installing over Vanta by hand) runs the old uninstaller with --updated first. Leave
  ; Vanta registered as a browser then: removing it, even for a moment, makes Windows forget that Vanta is
  ; your default browser. Only a real uninstall removes it.
  ${ifNot} ${isUpdated}
    !insertmacro vantaUnregister
  ${endIf}
!macroend

!macro vantaUnregister
  DeleteRegKey SHCTX "Software\Classes\VantaHTML"
  DeleteRegKey SHCTX "Software\Clients\StartMenuInternet\Vanta"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Vanta"
  DeleteRegValue SHCTX "Software\Classes\.htm\OpenWithProgids" "VantaHTML"
  DeleteRegValue SHCTX "Software\Classes\.html\OpenWithProgids" "VantaHTML"
  DeleteRegValue SHCTX "Software\Classes\.pdf\OpenWithProgids" "VantaHTML"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
