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
        SuspendLayout();

        Text = "Connect Windows PC — Print Hub";
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        MinimumSize = new Size(520, 420);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        Font = new Font("Segoe UI", 9.5F, FontStyle.Regular);

        var root = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            Padding = new Padding(24),
            ColumnCount = 1,
            RowCount = 10
        };
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        for (int i = 0; i < 10; i++)
        {
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        }

        var title = new Label
        {
            Text = "Connect Shop PC to Print Hub",
            Font = new Font("Segoe UI", 13.5F, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 4)
        };

        var subtitle = new Label
        {
            Text = "Open Dashboard → Printer Management to copy your 8-character Pairing Code.",
            ForeColor = Color.FromArgb(100, 116, 139),
            AutoSize = true,
            MaximumSize = new Size(460, 0),
            Margin = new Padding(0, 0, 0, 14)
        };

        var lblCode = new Label
        {
            Text = "Pairing Code *",
            Font = new Font("Segoe UI", 9F, FontStyle.Bold),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 4)
        };
        _pairingCodeBox = new TextBox
        {
            Dock = DockStyle.Fill,
            CharacterCasing = CharacterCasing.Upper,
            Font = new Font("Consolas", 13F, FontStyle.Bold),
            PlaceholderText = "e.g. AB12CD34",
            Margin = new Padding(0, 0, 0, 12)
        };

        var lblDev = new Label
        {
            Text = "Shop Counter PC Name",
            Font = new Font("Segoe UI", 9F, FontStyle.Bold),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 4)
        };
        _deviceNameBox = new TextBox
        {
            Dock = DockStyle.Fill,
            Text = initial.DeviceName,
            Margin = new Padding(0, 0, 0, 12)
        };

        var serverRow = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            ColumnCount = 2,
            RowCount = 1,
            Margin = new Padding(0, 0, 0, 10)
        };
        serverRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        serverRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        serverRow.RowStyles.Add(new RowStyle(SizeType.AutoSize));

        var lblApi = new Label
        {
            Text = "Server:",
            ForeColor = Color.FromArgb(100, 116, 139),
            AutoSize = true,
            Anchor = AnchorStyles.Left,
            Margin = new Padding(0, 4, 8, 4)
        };
        _apiUrlBox = new TextBox
        {
            Dock = DockStyle.Fill,
            Text = string.IsNullOrWhiteSpace(initial.ApiBaseUrl)
                ? "https://printhub-api-u122.onrender.com"
                : initial.ApiBaseUrl,
            ForeColor = Color.FromArgb(71, 85, 105),
            Margin = new Padding(0)
        };
        serverRow.Controls.Add(lblApi, 0, 0);
        serverRow.Controls.Add(_apiUrlBox, 1, 0);

        _autoStartBox = new CheckBox
        {
            Text = "Start automatically in background when Windows turns on",
            Checked = initial.AutoStartWithWindows,
            AutoSize = true,
            Margin = new Padding(0, 2, 0, 10)
        };

        _statusLabel = new Label
        {
            Text = "",
            ForeColor = Color.FromArgb(190, 18, 60),
            AutoSize = true,
            MaximumSize = new Size(460, 0),
            Margin = new Padding(0, 0, 0, 12)
        };

        _pairBtn = new Button
        {
            Text = "Connect & Start Background Agent",
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            MinimumSize = new Size(0, 44),
            Padding = new Padding(16, 10, 16, 10),
            BackColor = Color.FromArgb(37, 99, 235),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 10F, FontStyle.Bold),
            Cursor = Cursors.Hand,
            Margin = new Padding(0)
        };
        _pairBtn.FlatAppearance.BorderSize = 0;
        _pairBtn.Click += async (_, _) => await PairAsync();

        root.Controls.Add(title, 0, 0);
        root.Controls.Add(subtitle, 0, 1);
        root.Controls.Add(lblCode, 0, 2);
        root.Controls.Add(_pairingCodeBox, 0, 3);
        root.Controls.Add(lblDev, 0, 4);
        root.Controls.Add(_deviceNameBox, 0, 5);
        root.Controls.Add(serverRow, 0, 6);
        root.Controls.Add(_autoStartBox, 0, 7);
        root.Controls.Add(_statusLabel, 0, 8);
        root.Controls.Add(_pairBtn, 0, 9);

        Controls.Add(root);
        ResumeLayout(false);
        PerformLayout();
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
