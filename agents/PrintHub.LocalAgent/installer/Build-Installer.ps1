# Build self-contained Windows x64 executable for Print Hub Local Agent
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Project = Join-Path $Root "src\PrintHub.LocalAgent.App\PrintHub.LocalAgent.App.csproj"
$OutDir = Join-Path $Root "dist\win-x64"

Write-Host "Publishing Print Hub Windows Local Agent (win-x64)..."
dotnet publish $Project -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o $OutDir

Write-Host "Published to $OutDir"
Write-Host "Optional: place SumatraPDF.exe inside $OutDir\tools\SumatraPDF.exe for silent PDF spooling."
Write-Host "To package an installer .exe, compile installer\PrintHubAgent.iss with Inno Setup 6."
