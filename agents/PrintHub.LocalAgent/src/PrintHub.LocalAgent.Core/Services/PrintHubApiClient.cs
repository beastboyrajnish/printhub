using System.Net.Http;
using System.Net.Http.Json;
using PrintHub.LocalAgent.Core.Models;

namespace PrintHub.LocalAgent.Core.Services;

public sealed class PrintHubApiClient
{
    private readonly HttpClient _http;
    private readonly AgentConfig _config;

    public PrintHubApiClient(AgentConfig config)
    {
        _config = config;
        var handler = new SocketsHttpHandler
        {
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            PooledConnectionIdleTimeout = TimeSpan.FromMinutes(1),
            ConnectTimeout = TimeSpan.FromSeconds(15),
        };
        _http = new HttpClient(handler)
        {
            BaseAddress = new Uri(config.ApiBaseUrl.TrimEnd('/') + "/"),
            Timeout = TimeSpan.FromSeconds(30)
        };
    }

    private void ApplyDeviceHeaders(HttpRequestMessage req)
    {
        if (string.IsNullOrWhiteSpace(_config.DeviceId) || string.IsNullOrWhiteSpace(_config.DeviceSecret))
            throw new InvalidOperationException("Device is not paired yet.");

        req.Headers.Add("x-device-id", _config.DeviceId);
        req.Headers.Add("x-device-secret", _config.DeviceSecret);
    }

    public async Task<PairResponse> PairAsync(string pairingCode, CancellationToken ct)
    {
        var payload = new PairRequest
        {
            PairingCode = pairingCode.Trim().ToUpperInvariant(),
            DeviceName = _config.DeviceName,
            MachineId = Environment.MachineName,
            OsInfo = Environment.OSVersion.ToString(),
            AgentVersion = "1.0.0"
        };

        var resp = await _http.PostAsJsonAsync("agent/pair", payload, ct);
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<PairResponse>(cancellationToken: ct))!;
    }

    public async Task<HeartbeatResponse> HeartbeatAsync(CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "agent/heartbeat")
        {
            Content = JsonContent.Create(new
            {
                autoStartEnabled = _config.AutoStartWithWindows,
                agentVersion = "1.0.0"
            })
        };
        ApplyDeviceHeaders(req);
        var resp = await _http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<HeartbeatResponse>(cancellationToken: ct))!;
    }

    public async Task SyncPrintersAsync(List<SyncedPrinterDto> printers, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "agent/printers/sync")
        {
            Content = JsonContent.Create(new { printers })
        };
        ApplyDeviceHeaders(req);
        var resp = await _http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
    }

    public async Task<ClaimJobResponse> ClaimNextJobAsync(CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "agent/jobs/claim");
        ApplyDeviceHeaders(req);
        var resp = await _http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<ClaimJobResponse>(cancellationToken: ct))!;
    }

    public async Task DownloadSignedPdfAsync(string signedUrl, string destinationPath, CancellationToken ct)
    {
        var bytes = await _http.GetByteArrayAsync(signedUrl, ct);
        await File.WriteAllBytesAsync(destinationPath, bytes, ct);
    }

    public async Task ReportJobStatusAsync(
        string jobId,
        string status,
        string? spoolerJobId,
        string? errorMessage,
        CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"agent/jobs/{jobId}/status")
        {
            Content = JsonContent.Create(new
            {
                status,
                spoolerJobId,
                errorMessage
            })
        };
        ApplyDeviceHeaders(req);
        var resp = await _http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
    }

    public async Task<PendingOrderResponse> GetNextPendingOrderAsync(CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, "agent/orders/pending");
        ApplyDeviceHeaders(req);
        var resp = await _http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<PendingOrderResponse>(cancellationToken: ct))!;
    }

    public async Task AcceptPendingOrderAsync(string orderId, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"agent/orders/{orderId}/accept")
        {
            Content = JsonContent.Create(new { })
        };
        ApplyDeviceHeaders(req);
        var resp = await _http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
    }

    public async Task RejectPendingOrderAsync(string orderId, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"agent/orders/{orderId}/reject")
        {
            Content = JsonContent.Create(new { })
        };
        ApplyDeviceHeaders(req);
        var resp = await _http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
    }
}
