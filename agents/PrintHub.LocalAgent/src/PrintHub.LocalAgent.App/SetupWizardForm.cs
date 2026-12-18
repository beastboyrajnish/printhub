using PrintHub.LocalAgent.Core.Models;
using PrintHub.LocalAgent.Core.Services;

namespace PrintHub.LocalAgent.App;

public sealed class SetupWizardForm : Form
{
    private readonly TextBox _apiUrlBox;
    private readonly TextBox _pairingCodeBox;
    private readonly TextBox _deviceNameBox;
    private readonly CheckBox _autoStartBox;
    private readonly Label _statusLabel;
    private readonly Button _pairBtn;

    public AgentConfig ResultConfig { get; private set; }

    public SetupWizardForm(AgentConfig initial)
    {
        ResultConfig = initial;
        Text = "Print Hub Local Agent — Setup Wizard";
        Width = 480;
        Height = 360;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;

        var title = new Label
        {
            Text = "Connect Windows PC to Print Hub",
            Font = new Font("Segoe UI", 12, FontStyle.Bold),
            Location = new Point(24, 20),
            AutoSize = true
        };

        var lblApi = new Label { Text = "Print Hub API URL:", Location = new Point(24, 62), AutoSize = true };
        _apiUrlBox = new TextBox { Text = initial.ApiBaseUrl, Location = new Point(24, 82), Width = 410 };

        var lblCode = new Label { Text = "8-Character Pairing Code (from Shopkeeper Dashboard):", Location = new Point(24, 118), AutoSize = true };
        _pairingCodeBox = new TextBox { Location = new Point(24, 138), Width = 220, CharacterCasing = CharacterCasing.Upper };

        var lblDev = new Label { Text = "This PC Label:", Location = new Point(24, 174), AutoSize = true };
        _deviceNameBox = new TextBox { Text = initial.DeviceName, Location = new Point(24, 194), Width = 410 };

        _autoStartBox = new CheckBox
        {
            Text = "Start Print Hub Local Agent automatically with Windows",
            Checked = true,
            Location = new Point(24, 230),
            AutoSize = true
        };

        _statusLabel = new Label
        {
            Text = "Generate a pairing code in Dashboard → Printer Management.",
            ForeColor = Color.DimGray,
            Location = new Point(24, 260),
            Width = 410,
            Height = 20
        };

        _pairBtn = new Button
        {
            Text = "Pair Device & Start Agent",
            Location = new Point(254, 286),
            Width = 180,
            Height = 32
        };
        _pairBtn.Click += async (_, _) => await PairAsync();

        Controls.AddRange(new Control[]
        {
            title, lblApi, _apiUrlBox, lblCode, _pairingCodeBox,
            lblDev, _deviceNameBox, _autoStartBox, _statusLabel, _pairBtn
        });
    }

    private async Task PairAsync()
    {
        _pairBtn.Enabled = false;
        _statusLabel.ForeColor = Color.SteelBlue;
        _statusLabel.Text = "Pairing with Print Hub backend...";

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
            _statusLabel.ForeColor = Color.Crimson;
            _statusLabel.Text = $"Pairing failed: {ex.Message}";
            _pairBtn.Enabled = true;
        }
    }
}
