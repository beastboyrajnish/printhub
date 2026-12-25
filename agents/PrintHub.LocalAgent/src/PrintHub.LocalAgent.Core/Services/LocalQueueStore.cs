using System.Text.Json;
using PrintHub.LocalAgent.Core.Models;

namespace PrintHub.LocalAgent.Core.Services;

/// <summary>
/// File-backed persistent queue & idempotency registry so temporary network outages
/// never cause lost jobs or duplicate printing on restart.
/// </summary>
public sealed class LocalQueueStore
{
    private readonly string _statePath;
    private readonly string _tempPdfDir;
    private readonly SemaphoreSlim _lock = new(1, 1);
    private QueueState _state = new();

    private sealed class QueueState
    {
        public HashSet<string> CompletedJobUids { get; set; } = new();
        public List<LocalQueuedJobRecord> Jobs { get; set; } = new();
    }

    public LocalQueueStore(string appDataDir)
    {
        Directory.CreateDirectory(appDataDir);
        _statePath = Path.Combine(appDataDir, "queue-state.json");
        _tempPdfDir = Path.Combine(appDataDir, "spool-cache");
        Directory.CreateDirectory(_tempPdfDir);
        LoadSync();
    }

    private void LoadSync()
    {
        if (!File.Exists(_statePath)) return;
        try
        {
            var json = File.ReadAllText(_statePath);
            _state = JsonSerializer.Deserialize<QueueState>(json) ?? new QueueState();
        }
        catch
        {
            _state = new QueueState();
        }
        SweepCompletedSpoolFiles();
    }

    private void SweepCompletedSpoolFiles()
    {
        try
        {
            if (!Directory.Exists(_tempPdfDir)) return;
            var activePaths = new HashSet<string>(
                _state.Jobs.Where(j => j.State != "Completed").Select(j => Path.GetFullPath(j.LocalPdfPath)),
                StringComparer.OrdinalIgnoreCase);

            foreach (var file in Directory.GetFiles(_tempPdfDir, "*.pdf"))
            {
                if (!activePaths.Contains(Path.GetFullPath(file)))
                {
                    SecureShredTempFile(file);
                }
            }
        }
        catch
        {
            // Best effort cleanup
        }
    }

    private async Task PersistAsync()
    {
        var json = JsonSerializer.Serialize(_state, new JsonSerializerOptions { WriteIndented = true });
        await File.WriteAllTextAsync(_statePath, json);
    }

    public string GetSpoolPdfPath(string jobUid)
    {
        var safe = string.Concat(jobUid.Select(c => char.IsLetterOrDigit(c) || c == '-' ? c : '_'));
        return Path.Combine(_tempPdfDir, $"{safe}.pdf");
    }

    public async Task<bool> IsAlreadyCompletedOrQueuedAsync(string jobUid)
    {
        await _lock.WaitAsync();
        try
        {
            return _state.CompletedJobUids.Contains(jobUid) ||
                   _state.Jobs.Any(j => j.JobUid == jobUid && j.State != "Failed");
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task EnqueueAsync(LocalQueuedJobRecord record)
    {
        await _lock.WaitAsync();
        try
        {
            if (_state.CompletedJobUids.Contains(record.JobUid)) return;
            var existing = _state.Jobs.FirstOrDefault(j => j.JobUid == record.JobUid);
            if (existing is not null) return;
            _state.Jobs.Add(record);
            await PersistAsync();
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<List<LocalQueuedJobRecord>> GetPendingJobsAsync()
    {
        await _lock.WaitAsync();
        try
        {
            SweepCompletedSpoolFiles();
            return _state.Jobs
                .Where(j => j.State is "PendingPrint" or "PendingReport")
                .OrderBy(j => j.CreatedAt)
                .ToList();
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task UpdateJobStateAsync(string jobUid, string newState, string? error = null)
    {
        await _lock.WaitAsync();
        try
        {
            var job = _state.Jobs.FirstOrDefault(j => j.JobUid == jobUid);
            if (job is null) return;
            job.State = newState;
            job.LastError = error;
            if (newState == "Printing") job.Attempts++;

            if (newState == "Completed")
            {
                _state.CompletedJobUids.Add(jobUid);
                SecureShredTempFile(job.LocalPdfPath);
                _state.Jobs.Remove(job);
            }

            await PersistAsync();
        }
        finally
        {
            _lock.Release();
        }
    }

    private static void SecureShredTempFile(string path)
    {
        try
        {
            if (!File.Exists(path)) return;
            var len = new FileInfo(path).Length;
            if (len > 0)
            {
                using var fs = new FileStream(path, FileMode.Open, FileAccess.Write);
                var zeros = new byte[Math.Min(len, 65536)];
                fs.Write(zeros, 0, zeros.Length);
                fs.Flush();
            }
            File.Delete(path);
        }
        catch
        {
            // Best effort cleanup
        }
    }
}
