# Print Hub Windows Local Agent (C# / .NET 8)

The **Print Hub Local Agent** runs quietly in the Windows System Tray on the shopkeeper's PC to connect locally installed printers (USB, LAN/TCP-IP, and Wi-Fi) with the Print Hub backend.

## Features Implemented
- **Standalone Single-File `.exe`**: Packages all .NET & native libraries into one standalone `PrintHubLocalAgent.exe` (no loose `.dll` clutter).
- **Automatic Background Startup**: Starts automatically with Windows (`--background`) directly into the System Tray (`NotifyIcon`), and closing the window minimizes to the tray instead of exiting.
- **Top-Right Order Popup**: Shows a single always-on-top `ORDER ID` (`PH-...`) notification at the top-right corner of the Windows screen with one-click **Accept** (starts printing) and **Reject**.
- **Setup Wizard & Device Pairing**: Pairs using an 8-character pairing code from `Dashboard → Printer Management`, prefilled for `https://printhub-api-u122.onrender.com`.
- **Windows Print Spooler Integration**: Discovers installed printers (`System.Drawing.Printing` + `System.Printing`), monitors availability, and prints queued PDFs safely with duplicate prevention (`LocalQueueStore`).

## Building on Windows 10/11
Requires **.NET 8 SDK**:
```powershell
cd agents/PrintHub.LocalAgent
powershell -ExecutionPolicy Bypass -File .\installer\Build-Installer.ps1
```
Run `dist\win-x64\PrintHubLocalAgent.exe` directly, or compile `installer\PrintHubAgent.iss` with Inno Setup 6 to create `PrintHubLocalAgentSetup.exe`.
