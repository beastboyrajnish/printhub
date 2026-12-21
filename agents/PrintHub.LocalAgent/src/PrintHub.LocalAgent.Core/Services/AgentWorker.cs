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

                if (DateTimeOffset.UtcNow - lastSync > TimeSpan.FromSeconds(15))
                {
                    var printers = _driver.DiscoverInstalledPrinters();
                    LastPrinters = printers;
                    await _api.SyncPrintersAsync(printers, ct);
                    lastSync = DateTimeOffset.UtcNow;
                }

                var pendingOrder = await _api.GetNextPendingOrderAsync(ct);
                OnPendingOrderChanged?.Invoke(pendingOrder.Order);

                // First flush any locally queued jobs waiting for report or print
                await ProcessLocalQueueAsync(ct);

                // Claim new authorized job only when neither server nor local agent is paused/stopped
                if (!EmergencyStopped && !LocalPaused && ServerControlState == "running")
                {
                    var claimed = await _api.ClaimNextJobAsync(ct);
                    if (claimed.Job is not null)
                    {
                        await HandleClaimedJobAsync(claimed.Job, ct);
                    }
                }

                OnStateChanged?.Invoke();
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                IsConnected = false;
                OnLog?.Invoke($"Network/API interruption (local queue preserved): {ex.Message}");
                OnStateChanged?.Invoke();
            }

            await Task.Delay(TimeSpan.FromSeconds(4), ct);
        }
    }

    private async Task HandleClaimedJobAsync(ClaimedPrintJob job, CancellationToken ct)
    {
        if (await _queue.IsAlreadyCompletedOrQueuedAsync(job.JobUid))
        {
            OnLog?.Invoke($"Idempotency guard skipped duplicate job {job.JobUid}.");
            return;
        }

        var localPath = _queue.GetSpoolPdfPath(job.JobUid);
        await _api.DownloadSignedPdfAsync(job.DownloadUrl, localPath, ct);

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

        OnLog?.Invoke($"Downloaded job {job.OrderCode} ({job.JobUid}).");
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
                await _api.ReportJobStatusAsync(item.JobId, "completed", null, null, ct);
                await _queue.UpdateJobStateAsync(item.JobUid, "Completed");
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
                OnLog?.Invoke($"Printed {item.OrderCode} via Windows Spooler ({spoolerId}).");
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
                OnLog?.Invoke($"Print failed for {item.OrderCode}: {error}");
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
