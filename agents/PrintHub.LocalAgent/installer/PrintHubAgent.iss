; Inno Setup 6 Installer Script for Print Hub Windows Local Agent
[Setup]
AppName=Print Hub Local Agent
AppVersion=1.0.0
AppPublisher=Print Hub
DefaultDirName={localappdata}\PrintHubLocalAgent
DefaultGroupName=Print Hub Local Agent
OutputBaseFilename=PrintHubLocalAgentSetup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest

[Files]
Source: "..\dist\win-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
Root: HKCU; Subkey: "SOFTWARE\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "PrintHubLocalAgent"; ValueData: """{app}\PrintHubLocalAgent.exe"" --background"; Flags: uninsdeletevalue

[Icons]
Name: "{group}\Print Hub Local Agent"; Filename: "{app}\PrintHubLocalAgent.exe"
Name: "{autodesktop}\Print Hub Local Agent"; Filename: "{app}\PrintHubLocalAgent.exe"

[Run]
Filename: "{app}\PrintHubLocalAgent.exe"; Description: "Launch Print Hub Setup Wizard"; Flags: nowait postinstall skipifsilent
