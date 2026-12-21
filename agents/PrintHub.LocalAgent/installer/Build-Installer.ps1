# Build single-file standalone Windows x64 executable for Print Hub Local Agent
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Project = Join-Path $Root "src\PrintHub.LocalAgent.App\PrintHub.LocalAgent.App.csproj"
$OutDir = Join-Path $Root "dist\win-x64"

if (Test-Path $OutDir) {
  Remove-Item -Recurse -Force $OutDir
}

Write-Host "Publishing single-file Print Hub Windows Local Agent (win-x64)..."
dotnet publish $Project `
  -c Release `
  -r win-x64 `
  --self-contained true `
  -p:PublishSingleFile=true `
  -p:IncludeNativeLibrariesForSelfExtract=true `
  -p:IncludeAllContentForSelfExtract=true `
  -p:EnableCompressionInSingleFile=true `
  -o $OutDir

# Clean any leftover symbol files so only PrintHubLocalAgent.exe remains in dist root
Get-ChildItem -Path $OutDir -Filter "*.pdb" -ErrorAction SilentlyContinue | Remove-Item -Force

Write-Host "Published standalone executable to $OutDir\PrintHubLocalAgent.exe"
Write-Host "Optional: place SumatraPDF.exe inside $OutDir\tools\SumatraPDF.exe for silent PDF spooling."
Write-Host "To package an installer .exe, compile installer\PrintHubAgent.iss with Inno Setup 6."
