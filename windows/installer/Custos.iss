; Custos Agent — Inno Setup 6 script (build on Windows: see windows/README.md, section "Installer").
; Normal, visible installation: entry in Settings > Apps / Add-Remove Programs, Start-menu shortcut,
; a normal "Run" value (visible in Task Manager > Startup apps). Uninstall removes everything.
; No services, drivers, scheduled tasks, hidden files or AV exclusions are created.

#define AppName "Custos Agent"
#define AppVersion "1.0.0"
#define AppExe "Custos.Agent.exe"
#define PublishDir "..\publish\win-x64"

[Setup]
AppId={{6B1E7C1A-3F5D-4C55-9A7E-2C0D5A1B9F11}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Custos (self-hosted)
AppComments=Transparent device monitoring agent. Shows a tray icon whenever it runs.
DefaultDirName={autopf}\Custos Agent
DefaultGroupName=Custos Agent
DisableProgramGroupPage=yes
; Per-user install by default (no admin needed). The user may choose "install for all users" (requires admin).
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=output
OutputBaseFilename=CustosAgentSetup-{#AppVersion}-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
CloseApplications=yes
RestartApplications=no
; Optional code signing (recommended): configure a sign tool in the Inno IDE and uncomment.
; SignTool=signtool sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /a $f

[Languages]
Name: "ro"; MessagesFile: "compiler:Languages\Romanian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "autostart"; Description: "Pornește Custos Agent la autentificare (recomandat; vizibil în Manager activități › Aplicații de pornire)"; Flags: checkedonce
Name: "printlog"; Description: "Activează jurnalul Windows PrintService/Operational (necesită administrator; doar dacă PRINT va fi consimțit)"; Flags: unchecked; Check: IsAdminInstallMode

[Files]
Source: "{#PublishDir}\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; DestName: "README.txt"; Flags: ignoreversion isreadme

[Icons]
Name: "{autoprograms}\Custos Agent"; Filename: "{app}\{#AppExe}"
Name: "{autoprograms}\Dezinstalează Custos Agent"; Filename: "{uninstallexe}"

[Registry]
; HKA = HKCU for a per-user install, HKLM for an all-users install. Removed on uninstall.
Root: HKA; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "Custos Agent"; \
  ValueData: """{app}\{#AppExe}"" --background"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{sys}\wevtutil.exe"; Parameters: "sl Microsoft-Windows-PrintService/Operational /e:true"; Flags: runhidden; Tasks: printlog
Filename: "{app}\{#AppExe}"; Description: "Pornește Custos Agent acum (deschide înrolarea)"; Flags: nowait postinstall skipifsilent

[UninstallRun]
; 1) ask the running agent to exit cleanly, 2) unenrol from the server (best effort) and wipe local data.
Filename: "{app}\{#AppExe}"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "CustosQuit"
Filename: "{app}\{#AppExe}"; Parameters: "--uninstall-cleanup"; Flags: runhidden waituntilterminated; RunOnceId: "CustosCleanup"

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\Custos\Agent"
Type: dirifempty; Name: "{localappdata}\Custos"
