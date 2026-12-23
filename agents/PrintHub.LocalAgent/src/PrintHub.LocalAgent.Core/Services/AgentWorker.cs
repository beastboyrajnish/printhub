using PrintHub.LocalAgent.Core.Models;

namespace PrintHub.LocalAgent.Core.Services;

public sealed class AgentWorker
{
    private readonly PrintHubApiClient _api;
    private readonly LocalQueueStore _queue;
    private readonly IPrinterDriver _driver;

    public bool LocalPaused { get; set; }
    public bool EmergencyStopped { get; set; }
    public string ServerControlState { get; private set; } = "running";
    public bool IsConnected { get; private set; }
    public List<SyncedPrinterDto> LastPrinters { get; private set; } = new();

    public event Action<string>? OnLog;
    public event Action? OnStateChanged;
    public event Action<PendingOrderDto?>? OnPendingOrderChanged;

    public AgentWorker(PrintHubApiClient api, LocalQueueStore queue, IPrinterDriver driver)
    {
        _api = api;
        _queue = queue;
        _driver = driver;
    }

    private void SafeLog(string msg)
    {
        try { OnLog?.Invoke(msg); } catch { }
    }

    private void SafeStateChanged()
    {
        try { OnStateChanged?.Invoke(); } catch { }
    }

    private void SafePendingOrder(PendingOrderDto? order)
    {
        try { OnPendingOrderChanged?.Invoke(order); } catch { }
    }

    public async Task RunLoopAsync(CancellationToken ct)
    {
        var lastSync = DateTimeOffset.MinValue;

        while (!ct.IsCancellationRequested)
        {
            try
            {
                var hb = await _api.HeartbeatAsync(ct);
                IsConnected = true;
                ServerControlState = hb.PrintingControlState;

                if (DateTimeOffset.UtcNow - lastSync > TimeSpan.FromSeconds(60))
                {
                    try
                    {
                        var printers = _driver.DiscoverInstalledPrinters();
                        LastPrinters = printers;
                        await _api.SyncPrintersAsync(printers, ct);
                        lastSync = DateTimeOffset.UtcNow;
                    }
                    catch (Exception syncEx)
                    {
                        SafeLog($"Printer sync warning: {syncEx.Message}");
                    }
                }

                try
                {
                    var pendingOrder = await _api.GetNextPendingOrderAsync(ct);
                    SafePendingOrder(pendingOrder.Order);
                }
                catch
                {
                    // Older backend or transient network blip; keep heartbeat & spooler loop alive
                }

                // Flush any locally queued jobs first
                await ProcessLocalQueueAsync(ct);

                // Drain up to 5 authorized queued jobs per cycle so bursts print right away
                if (!EmergencyStopped && !LocalPaused && ServerControlState == "running")
                {
                    for (int batch = 0; batch < 5 && !ct.IsCancellationRequested; batch++)
                    {
                        var claimed = await _api.ClaimNextJobAsync(ct);
                        if (claimed.Job is null)
                            break;

                        await HandleClaimedJobAsync(claimed.Job, ct);

                        if (EmergencyStopped || LocalPaused || ServerControlState != "running")
                            break;
                    }
                }

                SafeStateChanged();
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                IsConnected = false;
                SafeLog($"Reconnecting after network interruption: {ex.Message}");
                SafeStateChanged();
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(4), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private async Task HandleClaimedJobAsync(ClaimedPrintJob job, CancellationToken ct)
    {
        if (await _queue.IsAlreadyCompletedOrQueuedAsync(job.JobUid))
        {
            SafeLog($"Idempotency guard skipped duplicate job {job.JobUid}.");
            return;
        }

        var localPath = _queue.GetSpoolPdfPath(job.JobUid);
        try
        {
            await _api.DownloadSignedPdfAsync(job.DownloadUrl, localPath, ct);
        }
        catch (Exception dlEx)
        {
            SafeLog($"PDF download failed for {job.OrderCode}: {dlEx.Message}");
            try
            {
                await _api.ReportJobStatusAsync(job.JobId, "failed", null, $"PDF download failed: {dlEx.Message}", ct);
            }
            catch
            {
                // Ignore secondary reporting failure
            }
            return;
        }

        await _queue.EnqueueAsync(new LocalQueuedJobRecord
        {
            JobId = job.JobId,
            JobUid = job.JobUid,
            OrderCode = job.OrderCode,
            PrinterName = job.PrinterName ?? "",
            LocalPdfPath = localPath,
            Copies = job.Copies,
            PaperSize = job.PaperSize,
            ColorMode = job.ColorMode,
            Duplex = job.Duplex,
            State = "PendingPrint"
        });

        SafeLog($"Downloaded job {job.OrderCode} ({job.JobUid}).");
        await ProcessLocalQueueAsync(ct);
    }

    private async Task ProcessLocalQueueAsync(CancellationToken ct)
    {
        var pending = await _queue.GetPendingJobsAsync();
        foreach (var item in pending)
        {
            if (EmergencyStopped || LocalPaused || ServerControlState != "running")
                break;

            if (item.State == "PendingReport")
            {
                try
                {
                    await _api.ReportJobStatusAsync(item.JobId, "completed", null, null, ct);
                    await _queue.UpdateJobStateAsync(item.JobUid, "Completed");
                }
                catch (Exception repEx)
                {
                    SafeLog($"Pending completion sync will retry for {item.OrderCode}: {repEx.Message}");
                }
                continue;
            }

            await _queue.UpdateJobStateAsync(item.JobUid, "Printing");
            try
            {
                await _api.ReportJobStatusAsync(item.JobId, "printing", null, null, ct);
            }
            catch
            {
                // Continue spooling safely; status will sync once network returns
            }

            var (success, spoolerId, error) = await _driver.PrintPdfAsync(item, ct);
            if (success)
            {
                SafeLog($"Printed {item.OrderCode} via Windows Spooler ({spoolerId}).");
                try
                {
                    await _api.ReportJobStatusAsync(item.JobId, "completed", spoolerId, null, ct);
                    await _queue.UpdateJobStateAsync(item.JobUid, "Completed");
                }
                catch
                {
                    // Network dropped right after print: mark PendingReport so it won't reprint!
                    await _queue.UpdateJobStateAsync(item.JobUid, "PendingReport");
                }
            }
            else
            {
                SafeLog($"Print failed for {item.OrderCode}: {error}");
                await _queue.UpdateJobStateAsync(item.JobUid, "Failed", error);
                try
                {
                    await _api.ReportJobStatusAsync(item.JobId, "failed", null, error, ct);
                }
                catch
                {
                    // Ignore transient failure reporting error
                }
            }
        }
    }
}
