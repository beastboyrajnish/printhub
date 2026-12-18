# Print Hub Windows Local Agent (C# / .NET 8)

The **Print Hub Local Agent** runs on the shopkeeper's Windows PC to connect locally installed printers (USB, LAN/TCP-IP, and Wi-Fi) with the Print Hub backend.

## Features Implemented
- **Setup Wizard & Device Pairing**: Pairs with a shop using a short-lived 8-character pairing code from `Dashboard -> Printer Management`.
- **Windows Print Spooler Integration**: Discovers installed printers (`System.Drawing.Printing` + `System.Printing`), reads colour/duplex/paper capabilities, monitors printer availability, and dispatches print-ready PDFs.
- **Offline Queue & Idempotency**: `LocalQueueStore` persists `PendingPrint` / `PendingReport` / `CompletedJobUids` on disk so temporary internet drops never lose or duplicate print jobs.
- **Printing Controls**: Enforces server-side `running` / `paused` / `emergency_stopped` states plus local Pause and Emergency Stop buttons.
- **Windows Auto-Start**: Optional `HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run` startup registration.

## Building on Windows 10/11
Requires **.NET 8 SDK**:
```powershell
cd agents/PrintHub.LocalAgent
powershell -ExecutionPolicy Bypass -File .\installer\Build-Installer.ps1
```
Run `dist\win-x64\PrintHubLocalAgent.exe` to open the Setup Wizard, or compile `installer\PrintHubAgent.iss` using Inno Setup 6 to create `PrintHubLocalAgentSetup.exe`.

> **Note**: Without the Windows Local Agent running, Print Hub's MVP continues to operate fully via **Manual Print Fallback** (shopkeepers download the print-ready PDF securely from Order Details and click **Mark Printed**).
