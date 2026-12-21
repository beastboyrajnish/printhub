using PrintHub.LocalAgent.Core.Models;
using PrintHub.LocalAgent.Core.Services;

namespace PrintHub.LocalAgent.App;

public sealed class MainStatusForm : Form
{
    private readonly AgentConfig _config;
    private readonly PrintHubApiClient _api;
    private readonly AgentWorker _worker;
    private readonly OrderPopupForm _orderPopup;
    private readonly CancellationTokenSource _cts = new();

    private readonly Label _connectionLabel;
    private readonly Label _controlLabel;
    private readonly ListBox _printersBox;
    private readonly ListBox _logsBox;
    private readonly Button _pauseBtn;
    private readonly Button _stopBtn;
    private readonly CheckBox _autoStartBox;

    public MainStatusForm(AgentConfig config)
    {
        _config = config;
        Text = $"Print Hub Local Agent — {config.ShopName ?? config.DeviceName}";
        Width = 640;
        Height = 480;
        StartPosition = FormStartPosition.CenterScreen;

        var queue = new LocalQueueStore(ConfigStorage.AppDataDir);
        _api = new PrintHubApiClient(config);
        var driver = new WindowsSpoolerPrinterDriver();
        _worker = new AgentWorker(_api, queue, driver);
        _orderPopup = new OrderPopupForm(
            orderId => _api.AcceptPendingOrderAsync(orderId, _cts.Token),
            orderId => _api.RejectPendingOrderAsync(orderId, _cts.Token));

        _connectionLabel = new Label
        {
            Text = "Connecting to Print Hub...",
            Font = new Font("Segoe UI", 10, FontStyle.Bold),
            Location = new Point(20, 16),
            AutoSize = true
        };

        _controlLabel = new Label
        {
            Text = "Control State: Checking...",
            Location = new Point(20, 42),
            AutoSize = true
        };

        _pauseBtn = new Button { Text = "Pause Agent", Location = new Point(360, 16), Width = 115, Height = 30 };
        _pauseBtn.Click += (_, _) =>
        {
            _worker.LocalPaused = !_worker.LocalPaused;
            _pauseBtn.Text = _worker.LocalPaused ? "Resume Agent" : "Pause Agent";
            RefreshUi();
        };

        _stopBtn = new Button
        {
            Text = "Emergency Stop",
            BackColor = Color.IndianRed,
            ForeColor = Color.White,
            Location = new Point(485, 16),
            Width = 120,
            Height = 30
        };
        _stopBtn.Click += (_, _) =>
        {
            _worker.EmergencyStopped = !_worker.EmergencyStopped;
            _stopBtn.Text = _worker.EmergencyStopped ? "Clear Stop" : "Emergency Stop";
            RefreshUi();
        };

        var lblPrinters = new Label { Text = "Detected Windows Printers (USB / LAN / Wi-Fi):", Location = new Point(20, 76), AutoSize = true };
        _printersBox = new ListBox { Location = new Point(20, 96), Width = 585, Height = 120 };

        var lblLogs = new Label { Text = "Activity & Queue Log:", Location = new Point(20, 226), AutoSize = true };
        _logsBox = new ListBox { Location = new Point(20, 246), Width = 585, Height = 140 };

        _autoStartBox = new CheckBox
        {
            Text = "Start automatically with Windows",
            Checked = config.AutoStartWithWindows,
            Location = new Point(20, 398),
            AutoSize = true
        };
        _autoStartBox.CheckedChanged += (_, _) =>
        {
            _config.AutoStartWithWindows = _autoStartBox.Checked;
            ConfigStorage.Save(_config);
        };

        Controls.AddRange(new Control[]
        {
            _connectionLabel, _controlLabel, _pauseBtn, _stopBtn,
            lblPrinters, _printersBox, lblLogs, _logsBox, _autoStartBox
        });

        _worker.OnLog += msg => BeginInvoke(() =>
        {
            _logsBox.Items.Insert(0, $"[{DateTime.Now:HH:mm:ss}] {msg}");
            if (_logsBox.Items.Count > 100) _logsBox.Items.RemoveAt(100);
        });
        _worker.OnStateChanged += () => BeginInvoke(RefreshUi);
        _worker.OnPendingOrderChanged += order => BeginInvoke(() => _orderPopup.ShowOrder(order));

        Load += (_, _) => Task.Run(() => _worker.RunLoopAsync(_cts.Token));
        FormClosing += (_, _) =>
        {
            _cts.Cancel();
            if (!_orderPopup.IsDisposed) _orderPopup.Close();
        };
    }

    private void RefreshUi()
    {
        _connectionLabel.Text = _worker.IsConnected
            ? $"Connected to Print Hub ({_config.ShopName})"
            : "Disconnected — Queued jobs preserved locally";
        _connectionLabel.ForeColor = _worker.IsConnected ? Color.DarkGreen : Color.DarkOrange;

        _controlLabel.Text =
            $"Server Control: {_worker.ServerControlState} | Local Pause: {_worker.LocalPaused} | Emergency Stop: {_worker.EmergencyStopped}";

        _printersBox.Items.Clear();
        foreach (var p in _worker.LastPrinters)
        {
            _printersBox.Items.Add(
                $"{p.Name} [{p.ConnectionType.ToUpperInvariant()}] — {p.Status} (Color: {p.SupportsColor}, Duplex: {p.SupportsDuplex})");
        }
    }
}
