using System.Diagnostics;
using System.Drawing.Printing;
using System.Printing;
using PrintHub.LocalAgent.Core.Models;

namespace PrintHub.LocalAgent.Core.Services;

public interface IPrinterDriver
{
    List<SyncedPrinterDto> DiscoverInstalledPrinters();
    Task<(bool Success, string? SpoolerJobId, string? Error)> PrintPdfAsync(
        LocalQueuedJobRecord job,
        CancellationToken ct);
}

/// <summary>
/// Integrates with Windows Print Spooler (System.Drawing.Printing & System.Printing)
/// to discover USB, LAN/TCP-IP, and Wi-Fi printers and submit print-ready PDFs.
/// </summary>
public sealed class WindowsSpoolerPrinterDriver : IPrinterDriver
{
    public List<SyncedPrinterDto> DiscoverInstalledPrinters()
    {
        var results = new List<SyncedPrinterDto>();
        var queueStatusMap = new Dictionary<string, (string Status, string Port, string Driver)>(StringComparer.OrdinalIgnoreCase);

        try
        {
            using var server = new LocalPrintServer();
            foreach (var pq in server.GetPrintQueues())
            {
                try
                {
                    var status = "online";
                    if (pq.IsOffline || pq.IsNotAvailable) status = "offline";
                    else if (pq.IsInError || pq.IsPaperJammed || pq.IsOutOfPaper) status = "error";
                    else if (pq.IsBusy || pq.IsPrinting) status = "busy";

                    queueStatusMap[pq.Name] = (status, pq.QueuePort?.Name ?? "", pq.QueueDriver?.Name ?? "");
                }
                finally
                {
                    pq.Dispose();
                }
            }
        }
        catch
        {
            // Fallback to PrinterSettings if spooler WMI/XPS is restricted
        }

        foreach (string printerName in PrinterSettings.InstalledPrinters)
        {
            var settings = new PrinterSettings { PrinterName = printerName };
            if (!settings.IsValid) continue;

            var paperSizes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (PaperSize ps in settings.PaperSizes)
            {
                if (ps.PaperName.Contains("A4", StringComparison.OrdinalIgnoreCase)) paperSizes.Add("A4");
                if (ps.PaperName.Contains("A3", StringComparison.OrdinalIgnoreCase)) paperSizes.Add("A3");
                if (ps.PaperName.Contains("Legal", StringComparison.OrdinalIgnoreCase)) paperSizes.Add("Legal");
                if (ps.PaperName.Contains("Letter", StringComparison.OrdinalIgnoreCase)) paperSizes.Add("Letter");
                if (ps.PaperName.Contains("4x6", StringComparison.OrdinalIgnoreCase)) paperSizes.Add("Photo4x6");
            }
            if (paperSizes.Count == 0) paperSizes.Add("A4");

            (string Status, string Port, string Driver) info = queueStatusMap.TryGetValue(printerName, out var found)
                ? found
                : ("online", "", "");

            var connType = "usb";
            if (info.Port.StartsWith("IP_", StringComparison.OrdinalIgnoreCase) ||
                info.Port.StartsWith("WSD", StringComparison.OrdinalIgnoreCase) ||
                info.Port.Contains("."))
            {
                connType = info.Port.StartsWith("WSD", StringComparison.OrdinalIgnoreCase) ? "wifi" : "lan";
            }

            results.Add(new SyncedPrinterDto
            {
                ExternalPrinterId = printerName,
                Name = printerName,
                ConnectionType = connType,
                DriverName = info.Driver,
                PortName = info.Port,
                Status = info.Status,
                SupportsColor = settings.SupportsColor,
                SupportsBw = true,
                SupportsDuplex = settings.CanDuplex,
                PaperSizes = paperSizes.ToList(),
                MaxDpi = 600
            });
        }

        return results;
    }

    public async Task<(bool Success, string? SpoolerJobId, string? Error)> PrintPdfAsync(
        LocalQueuedJobRecord job,
        CancellationToken ct)
    {
        if (!File.Exists(job.LocalPdfPath))
        {
            return (false, null, "Local print-ready PDF missing.");
        }

        var printerName = string.IsNullOrWhiteSpace(job.PrinterName)
            ? new PrinterSettings().PrinterName
            : job.PrinterName;

        var settings = new PrinterSettings { PrinterName = printerName };
        if (!settings.IsValid)
        {
            return (false, null, $"Printer '{printerName}' is not installed or invalid.");
        }

        // Preferred silent PDF spooling via bundled SumatraPDF.exe (installed by Setup Wizard)
        var sumatraPath = Path.Combine(AppContext.BaseDirectory, "tools", "SumatraPDF.exe");
        if (File.Exists(sumatraPath))
        {
            var printSettingsFlags = new List<string>
            {
                $"{Math.Max(1, job.Copies)}x",
                job.ColorMode == "bw" ? "monochrome" : "color",
                job.Duplex == "double" ? "duplex" : "simplex",
                $"paper={job.PaperSize}"
            };

            var psi = new ProcessStartInfo
            {
                FileName = sumatraPath,
                Arguments = $"-print-to \"{printerName}\" -print-settings \"{string.Join(",", printSettingsFlags)}\" -silent \"{job.LocalPdfPath}\"",
                CreateNoWindow = true,
                UseShellExecute = false,
                RedirectStandardError = true
            };

            using var proc = Process.Start(psi);
            if (proc is null)
            {
                return (false, null, "Failed to launch SumatraPDF spooler helper.");
            }
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(45));
            try
            {
                await proc.WaitForExitAsync(timeoutCts.Token);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                try { proc.Kill(entireProcessTree: true); } catch { }
                return (false, null, "Windows print spooler timed out after 45s.");
            }
            if (proc.ExitCode != 0)
            {
                var err = await proc.StandardError.ReadToEndAsync(ct);
                return (false, null, $"Spooler exited with code {proc.ExitCode}: {err}");
            }
            return (true, $"WIN-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}", null);
        }

        // Fallback to Windows shell 'printto' verb (uses registered Windows PDF handler)
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = job.LocalPdfPath,
                Verb = "printto",
                Arguments = $"\"{printerName}\"",
                CreateNoWindow = true,
                UseShellExecute = true
            };
            using var proc = Process.Start(psi);
            if (proc is not null)
            {
                await Task.Delay(1500, ct);
            }
            return (true, $"SHELL-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}", null);
        }
        catch (Exception ex)
        {
            return (false, null, $"Windows Print Spooler error: {ex.Message}");
        }
    }
}
