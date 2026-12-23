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

    private readonly NotifyIcon _trayIcon;
    private readonly ToolStripMenuItem _trayPauseItem;
    private readonly Label _shopTitleLabel;
    private readonly Label _connectionLabel;
    private readonly ListBox _printersBox;
    private readonly ListBox _logsBox;
    private readonly Button _pauseBtn;
    private readonly Button _hideBtn;
    private readonly CheckBox _autoStartBox;

    private bool _allowExit;
    private readonly bool _startInBackground;
    private string _lastPrintersSignature = string.Empty;

    public MainStatusForm(AgentConfig config, bool startInBackground = false)
    {
        _config = config;
        _startInBackground = startInBackground;

        Text = $"Print Hub — {config.ShopName ?? config.DeviceName}";
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(560, 440);
        MinimumSize = new Size(500, 400);
        StartPosition = FormStartPosition.CenterScreen;
        ShowInTaskbar = !startInBackground;
        BackColor = Color.FromArgb(248, 250, 252);
        Font = new Font("Segoe UI", 9.5F, FontStyle.Regular);

        var queue = new LocalQueueStore(ConfigStorage.AppDataDir);
        _api = new PrintHubApiClient(config);
        var driver = new WindowsSpoolerPrinterDriver();
        _worker = new AgentWorker(_api, queue, driver);
        _orderPopup = new OrderPopupForm(
            orderId => _api.AcceptPendingOrderAsync(orderId, _cts.Token),
            orderId => _api.RejectPendingOrderAsync(orderId, _cts.Token));

        // Top Header Card
        var headerPanel = new Panel
        {
            Dock = DockStyle.Top,
            Height = 76,
            BackColor = Color.White,
            Padding = new Padding(18, 12, 18, 12)
        };
        headerPanel.Paint += (_, e) =>
        {
            using var pen = new Pen(Color.FromArgb(226, 232, 240), 1);
            e.Graphics.DrawLine(pen, 0, headerPanel.Height - 1, headerPanel.Width, headerPanel.Height - 1);
        };

        var headerLayout = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            ColumnCount = 2,
            RowCount = 1
        };
        headerLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        headerLayout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

        var titleStack = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            FlowDirection = FlowDirection.TopDown,
            WrapContents = false,
            Padding = new Padding(0, 2, 0, 0)
        };
        _shopTitleLabel = new Label
        {
            Text = config.ShopName ?? config.DeviceName,
            Font = new Font("Segoe UI", 11.5F, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true
        };
        _connectionLabel = new Label
        {
            Text = "● Connecting to Print Hub...",
            Font = new Font("Segoe UI", 9F, FontStyle.Bold),
            ForeColor = Color.FromArgb(217, 119, 6),
            AutoSize = true
        };
        titleStack.Controls.Add(_shopTitleLabel);
        titleStack.Controls.Add(_connectionLabel);

        var buttonStrip = new FlowLayoutPanel
        {
            AutoSize = true,
            FlowDirection = FlowDirection.LeftToRight,
            WrapContents = false,
            Anchor = AnchorStyles.Right,
            Margin = new Padding(0, 8, 0, 0)
        };

        _pauseBtn = new Button
        {
            Text = "Pause Printing",
            AutoSize = true,
            MinimumSize = new Size(118, 34),
            Padding = new Padding(10, 0, 10, 0),
            BackColor = Color.FromArgb(254, 243, 199),
            ForeColor = Color.FromArgb(146, 64, 14),
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 9F, FontStyle.Bold),
            Cursor = Cursors.Hand,
            Margin = new Padding(0, 0, 8, 0)
        };
        _pauseBtn.FlatAppearance.BorderColor = Color.FromArgb(252, 211, 77);
        _pauseBtn.Click += (_, _) => TogglePause();

        _hideBtn = new Button
        {
            Text = "Hide to Tray",
            AutoSize = true,
            MinimumSize = new Size(106, 34),
            Padding = new Padding(10, 0, 10, 0),
            BackColor = Color.FromArgb(241, 245, 249),
            ForeColor = Color.FromArgb(30, 41, 59),
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 9F, FontStyle.Bold),
            Cursor = Cursors.Hand
        };
        _hideBtn.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);
        _hideBtn.Click += (_, _) => HideToTray();

        buttonStrip.Controls.Add(_pauseBtn);
        buttonStrip.Controls.Add(_hideBtn);
        headerLayout.Controls.Add(titleStack, 0, 0);
        headerLayout.Controls.Add(buttonStrip, 1, 0);
        headerPanel.Controls.Add(headerLayout);

        // Main Content Grid
        var bodyGrid = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(18, 14, 18, 10),
            ColumnCount = 1,
            RowCount = 4
        };
        bodyGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        bodyGrid.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        bodyGrid.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        bodyGrid.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        bodyGrid.RowStyles.Add(new RowStyle(SizeType.Percent, 50));

        var lblPrinters = new Label
        {
            Text = "Installed Windows Printers",
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            ForeColor = Color.FromArgb(51, 65, 85),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 6)
        };
        _printersBox = new ListBox
        {
            Dock = DockStyle.Fill,
            BorderStyle = BorderStyle.FixedSingle,
            IntegralHeight = false,
            Font = new Font("Segoe UI", 9.5F),
            Margin = new Padding(0, 0, 0, 12)
        };

        var lblLogs = new Label
        {
            Text = "Recent Print Activity",
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            ForeColor = Color.FromArgb(51, 65, 85),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 6)
        };
        _logsBox = new ListBox
        {
            Dock = DockStyle.Fill,
            BorderStyle = BorderStyle.FixedSingle,
            IntegralHeight = false,
            Font = new Font("Segoe UI", 9F),
            ForeColor = Color.FromArgb(71, 85, 105)
        };

        bodyGrid.Controls.Add(lblPrinters, 0, 0);
        bodyGrid.Controls.Add(_printersBox, 0, 1);
        bodyGrid.Controls.Add(lblLogs, 0, 2);
        bodyGrid.Controls.Add(_logsBox, 0, 3);

        // Footer Bar
        var footerPanel = new Panel
        {
            Dock = DockStyle.Bottom,
            Height = 46,
            BackColor = Color.White,
            Padding = new Padding(18, 8, 18, 8)
        };
        footerPanel.Paint += (_, e) =>
        {
            using var pen = new Pen(Color.FromArgb(226, 232, 240), 1);
            e.Graphics.DrawLine(pen, 0, 0, footerPanel.Width, 0);
        };

        var footerLayout = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            ColumnCount = 2,
            RowCount = 1
        };
        footerLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        footerLayout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

        _autoStartBox = new CheckBox
        {
            Text = "Run automatically in background on Windows startup",
            Checked = config.AutoStartWithWindows,
            AutoSize = true,
            Anchor = AnchorStyles.Left
        };
        _autoStartBox.CheckedChanged += (_, _) =>
        {
            _config.AutoStartWithWindows = _autoStartBox.Checked;
            ConfigStorage.Save(_config);
        };

        var resetLink = new LinkLabel
        {
            Text = "Change Shop",
            AutoSize = true,
            Anchor = AnchorStyles.Right,
            LinkColor = Color.FromArgb(37, 99, 235),
            Padding = new Padding(0, 4, 0, 0)
        };
        resetLink.Click += (_, _) => ChangeShop();

        footerLayout.Controls.Add(_autoStartBox, 0, 0);
        footerLayout.Controls.Add(resetLink, 1, 0);
        footerPanel.Controls.Add(footerLayout);

        Controls.Add(bodyGrid);
        Controls.Add(footerPanel);
        Controls.Add(headerPanel);

        // Windows System Tray Icon (keeps agent running 24/7 in background)
        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Open Print Hub Agent", null, (_, _) => RestoreFromTray());
        _trayPauseItem = new ToolStripMenuItem("Pause Printing", null, (_, _) => TogglePause());
        trayMenu.Items.Add(_trayPauseItem);
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Exit Agent", null, (_, _) =>
        {
            _allowExit = true;
            _cts.Cancel();
            _trayIcon!.Visible = false;
            Application.Exit();
        });

        _trayIcon = new NotifyIcon
        {
            Icon = SystemIcons.Application,
            Text = $"Print Hub — {config.ShopName ?? config.DeviceName}",
            ContextMenuStrip = trayMenu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => RestoreFromTray();

        _worker.OnLog += msg => SafeUi(() =>
        {
            _logsBox.Items.Insert(0, $"[{DateTime.Now:HH:mm}] {msg}");
            if (_logsBox.Items.Count > 50) _logsBox.Items.RemoveAt(50);
        });
        _worker.OnStateChanged += () => SafeUi(RefreshUi);
        _worker.OnPendingOrderChanged += order => SafeUi(() => _orderPopup.ShowOrder(order));

        Load += (_, _) =>
        {
            Task.Run(() => _worker.RunLoopAsync(_cts.Token));
            if (_startInBackground)
            {
                SafeUi(HideToTray);
            }
        };

        FormClosing += (_, e) =>
        {
            if (!_allowExit && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                HideToTray();
                return;
            }
            _cts.Cancel();
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            if (!_orderPopup.IsDisposed) _orderPopup.Close();
        };
    }

    private void SafeUi(Action action)
    {
        try
        {
            if (IsDisposed || Disposing || !IsHandleCreated) return;
            BeginInvoke(action);
        }
        catch
        {
            // Ignore shutdown / handle race
        }
    }

    private void TogglePause()
    {
        _worker.LocalPaused = !_worker.LocalPaused;
        RefreshUi();
    }

    private void HideToTray()
    {
        Hide();
    }

    private void RestoreFromTray()
    {
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
    }

    private void ChangeShop()
    {
        if (MessageBox.Show(
                "Disconnect this PC and pair with another shop?",
                "Change Shop",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question) != DialogResult.Yes)
        {
            return;
        }

        _config.DeviceId = null;
        _config.DeviceSecret = null;
        _config.ShopId = null;
        _config.ShopName = null;
        ConfigStorage.Save(_config);
        _allowExit = true;
        Application.Restart();
    }

    private void RefreshUi()
    {
        if (_worker.LocalPaused || _worker.ServerControlState != "running")
        {
            _connectionLabel.Text = "● Printing Paused — Waiting to Resume";
            _connectionLabel.ForeColor = Color.FromArgb(217, 119, 6);
        }
        else if (_worker.IsConnected)
        {
            _connectionLabel.Text = "● Connected — Ready for Print Orders";
            _connectionLabel.ForeColor = Color.FromArgb(5, 150, 105);
        }
        else
        {
            _connectionLabel.Text = "● Reconnecting to Print Hub...";
            _connectionLabel.ForeColor = Color.FromArgb(217, 119, 6);
        }

        _pauseBtn.Text = _worker.LocalPaused ? "Resume Printing" : "Pause Printing";
        _pauseBtn.BackColor = _worker.LocalPaused
            ? Color.FromArgb(209, 250, 229)
            : Color.FromArgb(254, 243, 199);
        _pauseBtn.ForeColor = _worker.LocalPaused
            ? Color.FromArgb(6, 95, 70)
            : Color.FromArgb(146, 64, 14);
        _trayPauseItem.Text = _worker.LocalPaused ? "Resume Printing" : "Pause Printing";

        var signature = _worker.LastPrinters.Count == 0
            ? "empty"
            : string.Join("|", _worker.LastPrinters.Select(p => $"{p.Name}:{p.Status}:{p.SupportsColor}:{p.ConnectionType}"));

        if (signature == _lastPrintersSignature) return;
        _lastPrintersSignature = signature;

        _printersBox.BeginUpdate();
        _printersBox.Items.Clear();
        if (_worker.LastPrinters.Count == 0)
        {
            _printersBox.Items.Add("Detecting installed Windows printers...");
        }
        else
        {
            foreach (var p in _worker.LastPrinters)
            {
                var colorCap = p.SupportsColor ? "Colour" : "B&W";
                _printersBox.Items.Add($"{p.Name} ({p.ConnectionType.ToUpperInvariant()} • {colorCap}) — {p.Status}");
            }
        }
        _printersBox.EndUpdate();
    }
}
