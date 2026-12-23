# Build single-file standalone Windows x64 executable for Print Hub Local Agent
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$AppDir = Join-Path $Root "src\PrintHub.LocalAgent.App"
$Project = Join-Path $AppDir "PrintHub.LocalAgent.App.csproj"
$ToolsDir = Join-Path $AppDir "tools"
$SumatraExe = Join-Path $ToolsDir "SumatraPDF.exe"
$OutDir = Join-Path $Root "dist\win-x64"

# Bundle silent PDF spooler (SumatraPDF portable) inside the single-file .exe so zero external PDF reader is needed
if (-not (Test-Path $SumatraExe)) {
  try {
    New-Item -ItemType Directory -Force -Path $ToolsDir | Out-Null
    $ZipPath = Join-Path $ToolsDir "SumatraPDF.zip"
    Write-Host "Downloading silent PDF spooler helper (SumatraPDF 3.5.2 x64)..."
    Invoke-WebRequest -Uri "https://www.sumatrapdfreader.org/dl/rel/3.5.2/SumatraPDF-3.5.2-64.zip" -OutFile $ZipPath -UseBasicParsing
    Expand-Archive -Path $ZipPath -DestinationPath $ToolsDir -Force
    $Extracted = Join-Path $ToolsDir "SumatraPDF-3.5.2-64.exe"
    if (Test-Path $Extracted) {
      Move-Item -Path $Extracted -Destination $SumatraExe -Force
    }
    Remove-Item -Path $ZipPath -Force -ErrorAction SilentlyContinue
  } catch {
    Write-Warning "Could not bundle SumatraPDF helper: $_ (will fallback to Windows printto verb)"
  }
}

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
Write-Host "To package an installer .exe, compile installer\PrintHubAgent.iss with Inno Setup 6."
