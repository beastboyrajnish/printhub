using PrintHub.LocalAgent.Core.Models;
using PrintHub.LocalAgent.Core.Services;

namespace PrintHub.LocalAgent.App;

public sealed class SetupWizardForm : Form
{
    private readonly TextBox _pairingCodeBox;
    private readonly TextBox _deviceNameBox;
    private readonly TextBox _apiUrlBox;
    private readonly CheckBox _autoStartBox;
    private readonly Label _statusLabel;
    private readonly Button _pairBtn;

    public AgentConfig ResultConfig { get; private set; }

    public SetupWizardForm(AgentConfig initial)
    {
        ResultConfig = initial;
        Text = "Connect Windows PC — Print Hub";
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(460, 360);
        MinimumSize = new Size(440, 340);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        Font = new Font("Segoe UI", 9.5F, FontStyle.Regular);

        var root = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(22),
            ColumnCount = 1,
            RowCount = 8,
            AutoSize = false
        };
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));

        var title = new Label
        {
            Text = "Connect Shop PC to Print Hub",
            Font = new Font("Segoe UI", 13F, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 4)
        };

        var subtitle = new Label
        {
            Text = "Open Dashboard → Printer Management to copy your 8-character Pairing Code.",
            ForeColor = Color.FromArgb(100, 116, 139),
            AutoSize = true,
            MaximumSize = new Size(410, 0),
            Margin = new Padding(0, 0, 0, 14)
        };

        var lblCode = new Label
        {
            Text = "Pairing Code *",
            Font = new Font("Segoe UI", 9F, FontStyle.Bold),
            AutoSize = true
        };
        _pairingCodeBox = new TextBox
        {
            Dock = DockStyle.Top,
            CharacterCasing = CharacterCasing.Upper,
            Font = new Font("Consolas", 13F, FontStyle.Bold),
            PlaceholderText = "e.g. AB12CD34",
            Margin = new Padding(0, 4, 0, 12)
        };

        var lblDev = new Label
        {
            Text = "Shop Counter PC Name",
            Font = new Font("Segoe UI", 9F, FontStyle.Bold),
            AutoSize = true
        };
        _deviceNameBox = new TextBox
        {
            Dock = DockStyle.Top,
            Text = initial.DeviceName,
            Margin = new Padding(0, 4, 0, 12)
        };

        var serverRow = new FlowLayoutPanel
        {
            Dock = DockStyle.Top,
            AutoSize = true,
            FlowDirection = FlowDirection.LeftToRight,
            WrapContents = false,
            Margin = new Padding(0, 0, 0, 8)
        };
        var lblApi = new Label
        {
            Text = "Server:",
            ForeColor = Color.FromArgb(100, 116, 139),
            AutoSize = true,
            Padding = new Padding(0, 5, 6, 0)
        };
        _apiUrlBox = new TextBox
        {
            Text = string.IsNullOrWhiteSpace(initial.ApiBaseUrl)
                ? "https://printhub-api-u122.onrender.com"
                : initial.ApiBaseUrl,
            Width = 345,
            ForeColor = Color.FromArgb(71, 85, 105)
        };
        serverRow.Controls.Add(lblApi);
        serverRow.Controls.Add(_apiUrlBox);

        _autoStartBox = new CheckBox
        {
            Text = "Start automatically in background when Windows turns on",
            Checked = initial.AutoStartWithWindows,
            AutoSize = true,
            Margin = new Padding(0, 4, 0, 8)
        };

        _statusLabel = new Label
        {
            Text = "",
            ForeColor = Color.FromArgb(190, 18, 60),
            Dock = DockStyle.Fill,
            AutoSize = false
        };

        _pairBtn = new Button
        {
            Text = "Connect & Start Background Agent",
            Dock = DockStyle.Fill,
            Height = 38,
            BackColor = Color.FromArgb(37, 99, 235),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 10F, FontStyle.Bold),
            Cursor = Cursors.Hand
        };
        _pairBtn.FlatAppearance.BorderSize = 0;
        _pairBtn.Click += async (_, _) => await PairAsync();

        root.Controls.Add(title, 0, 0);
        root.Controls.Add(subtitle, 0, 1);
        root.Controls.Add(lblCode, 0, 2);
        root.Controls.Add(_pairingCodeBox, 0, 3);
        root.Controls.Add(lblDev, 0, 4);
        root.Controls.Add(_deviceNameBox, 0, 5);

        var bottomStack = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            FlowDirection = FlowDirection.TopDown,
            WrapContents = false
        };
        bottomStack.Controls.Add(serverRow);
        bottomStack.Controls.Add(_autoStartBox);
        bottomStack.Controls.Add(_statusLabel);
        root.Controls.Add(bottomStack, 0, 6);
        root.Controls.Add(_pairBtn, 0, 7);

        Controls.Add(root);
    }

    private async Task PairAsync()
    {
        if (string.IsNullOrWhiteSpace(_pairingCodeBox.Text))
        {
            _statusLabel.ForeColor = Color.FromArgb(190, 18, 60);
            _statusLabel.Text = "Please enter the 8-character pairing code from your dashboard.";
            return;
        }

        _pairBtn.Enabled = false;
        _statusLabel.ForeColor = Color.FromArgb(37, 99, 235);
        _statusLabel.Text = "Connecting to Print Hub...";

        try
        {
            ResultConfig.ApiBaseUrl = _apiUrlBox.Text.Trim();
            ResultConfig.DeviceName = _deviceNameBox.Text.Trim();
            ResultConfig.AutoStartWithWindows = _autoStartBox.Checked;

            var client = new PrintHubApiClient(ResultConfig);
            var res = await client.PairAsync(_pairingCodeBox.Text, CancellationToken.None);

            ResultConfig.DeviceId = res.DeviceId;
            ResultConfig.DeviceSecret = res.DeviceSecret;
            ResultConfig.ShopId = res.ShopId;
            ResultConfig.ShopName = res.ShopName;

            ConfigStorage.Save(ResultConfig);
            DialogResult = DialogResult.OK;
            Close();
        }
        catch (Exception ex)
        {
            _statusLabel.ForeColor = Color.FromArgb(190, 18, 60);
            _statusLabel.Text = $"Could not connect: {ex.Message}";
            _pairBtn.Enabled = true;
        }
    }
}
