using System.Text.Json.Serialization;

namespace PrintHub.LocalAgent.Core.Models;

public sealed class AgentConfig
{
    public string ApiBaseUrl { get; set; } = "https://printhub-api-u122.onrender.com";
    public string? DeviceId { get; set; }
    public string? DeviceSecret { get; set; }
    public string? ShopId { get; set; }
    public string? ShopName { get; set; }
    public string DeviceName { get; set; } = Environment.MachineName;
    public bool AutoStartWithWindows { get; set; } = true;
}

public sealed class PairRequest
{
    [JsonPropertyName("pairingCode")]
    public string PairingCode { get; set; } = string.Empty;

    [JsonPropertyName("deviceName")]
    public string DeviceName { get; set; } = string.Empty;

    [JsonPropertyName("machineId")]
    public string MachineId { get; set; } = string.Empty;

    [JsonPropertyName("osInfo")]
    public string OsInfo { get; set; } = string.Empty;

    [JsonPropertyName("agentVersion")]
    public string AgentVersion { get; set; } = "1.0.0";
}

public sealed class PairResponse
{
    [JsonPropertyName("deviceId")]
    public string DeviceId { get; set; } = string.Empty;

    [JsonPropertyName("shopId")]
    public string ShopId { get; set; } = string.Empty;

    [JsonPropertyName("shopName")]
    public string ShopName { get; set; } = string.Empty;

    [JsonPropertyName("deviceSecret")]
    public string DeviceSecret { get; set; } = string.Empty;
}

public sealed class HeartbeatResponse
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    [JsonPropertyName("printingControlState")]
    public string PrintingControlState { get; set; } = "paused";

    [JsonPropertyName("shopStatus")]
    public string ShopStatus { get; set; } = "active";
}

public sealed class SyncedPrinterDto
{
    [JsonPropertyName("externalPrinterId")]
    public string ExternalPrinterId { get; set; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("connectionType")]
    public string ConnectionType { get; set; } = "usb";

    [JsonPropertyName("driverName")]
    public string? DriverName { get; set; }

    [JsonPropertyName("portName")]
    public string? PortName { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = "unknown";

    [JsonPropertyName("supportsColor")]
    public bool SupportsColor { get; set; }

    [JsonPropertyName("supportsBw")]
    public bool SupportsBw { get; set; } = true;

    [JsonPropertyName("supportsDuplex")]
    public bool SupportsDuplex { get; set; }

    [JsonPropertyName("paperSizes")]
    public List<string> PaperSizes { get; set; } = new() { "A4" };

    [JsonPropertyName("maxDpi")]
    public int MaxDpi { get; set; } = 600;
}

public sealed class ClaimJobResponse
{
    [JsonPropertyName("printingControlState")]
    public string PrintingControlState { get; set; } = "paused";

    [JsonPropertyName("job")]
    public ClaimedPrintJob? Job { get; set; }
}

public sealed class ClaimedPrintJob
{
    [JsonPropertyName("jobId")]
    public string JobId { get; set; } = string.Empty;

    [JsonPropertyName("jobUid")]
    public string JobUid { get; set; } = string.Empty;

    [JsonPropertyName("orderId")]
    public string OrderId { get; set; } = string.Empty;

    [JsonPropertyName("orderCode")]
    public string OrderCode { get; set; } = string.Empty;

    [JsonPropertyName("printerName")]
    public string? PrinterName { get; set; }

    [JsonPropertyName("externalPrinterId")]
    public string? ExternalPrinterId { get; set; }

    [JsonPropertyName("copies")]
    public int Copies { get; set; } = 1;

    [JsonPropertyName("paperSize")]
    public string PaperSize { get; set; } = "A4";

    [JsonPropertyName("colorMode")]
    public string ColorMode { get; set; } = "bw";

    [JsonPropertyName("duplex")]
    public string Duplex { get; set; } = "single";

    [JsonPropertyName("downloadUrl")]
    public string DownloadUrl { get; set; } = string.Empty;
}

public sealed class LocalQueuedJobRecord
{
    public string JobId { get; set; } = string.Empty;
    public string JobUid { get; set; } = string.Empty;
    public string OrderCode { get; set; } = string.Empty;
    public string PrinterName { get; set; } = string.Empty;
    public string LocalPdfPath { get; set; } = string.Empty;
    public int Copies { get; set; } = 1;
    public string PaperSize { get; set; } = "A4";
    public string ColorMode { get; set; } = "bw";
    public string Duplex { get; set; } = "single";
    public string State { get; set; } = "PendingPrint"; // PendingPrint | Printing | Completed | PendingReport | Failed
    public int Attempts { get; set; }
    public string? LastError { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class PendingOrderResponse
{
    [JsonPropertyName("order")]
    public PendingOrderDto? Order { get; set; }
}

public sealed class PendingOrderDto
{
    [JsonPropertyName("orderId")]
    public string OrderId { get; set; } = string.Empty;

    [JsonPropertyName("orderCode")]
    public string OrderCode { get; set; } = string.Empty;

    [JsonPropertyName("customerLabel")]
    public string CustomerLabel { get; set; } = string.Empty;

    [JsonPropertyName("summary")]
    public string Summary { get; set; } = string.Empty;

    [JsonPropertyName("totalAmount")]
    public decimal TotalAmount { get; set; }
}
