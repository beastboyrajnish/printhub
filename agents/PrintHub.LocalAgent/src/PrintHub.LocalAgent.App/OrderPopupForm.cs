using PrintHub.LocalAgent.Core.Models;

namespace PrintHub.LocalAgent.App;

/// <summary>
/// Always-on-top Windows notification card pinned at the top-right corner of the desktop.
/// Shows only one incoming order at a time with Accept (starts printing) and Reject actions.
/// </summary>
public sealed class OrderPopupForm : Form
{
    private readonly Func<string, Task> _onAccept;
    private readonly Func<string, Task> _onReject;
    private readonly Label _titleLabel;
    private readonly Label _orderCodeLabel;
    private readonly Label _summaryLabel;
    private readonly Button _acceptBtn;
    private readonly Button _rejectBtn;

    private PendingOrderDto? _currentOrder;
    private bool _busy;

    protected override bool ShowWithoutActivation => true;

    public OrderPopupForm(Func<string, Task> onAccept, Func<string, Task> onReject)
    {
        _onAccept = onAccept;
        _onReject = onReject;

        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.Dpi;
        TopMost = true;
        ShowInTaskbar = false;
        BackColor = Color.White;
        Width = 320;
        Height = 148;

        Paint += (_, e) =>
        {
            using var pen = new Pen(Color.FromArgb(15, 23, 42), 2);
            e.Graphics.DrawRectangle(pen, 1, 1, Width - 3, Height - 3);
        };

        _titleLabel = new Label
        {
            Text = "ORDER ID",
            Font = new Font("Segoe UI", 8.5F, FontStyle.Bold),
            ForeColor = Color.FromArgb(100, 116, 139),
            Location = new Point(16, 14),
            AutoSize = true
        };

        _orderCodeLabel = new Label
        {
            Text = "PH-",
            Font = new Font("Segoe UI", 14F, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            Location = new Point(14, 34),
            Width = 290,
            Height = 28
        };

        _summaryLabel = new Label
        {
            Text = "",
            Font = new Font("Segoe UI", 9F, FontStyle.Regular),
            ForeColor = Color.FromArgb(71, 85, 105),
            Location = new Point(16, 66),
            Width = 288,
            Height = 22
        };

        _acceptBtn = new Button
        {
            Text = "Accept",
            BackColor = Color.FromArgb(5, 150, 105),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            Location = new Point(16, 98),
            Width = 138,
            Height = 36,
            Cursor = Cursors.Hand
        };
        _acceptBtn.FlatAppearance.BorderSize = 0;
        _acceptBtn.Click += async (_, _) => await HandleActionAsync(true);

        _rejectBtn = new Button
        {
            Text = "Reject",
            BackColor = Color.FromArgb(255, 241, 242),
            ForeColor = Color.FromArgb(190, 18, 60),
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            Location = new Point(166, 98),
            Width = 138,
            Height = 36,
            Cursor = Cursors.Hand
        };
        _rejectBtn.FlatAppearance.BorderColor = Color.FromArgb(253, 164, 175);
        _rejectBtn.FlatAppearance.BorderSize = 1;
        _rejectBtn.Click += async (_, _) => await HandleActionAsync(false);

        Controls.AddRange(new Control[]
        {
            _titleLabel, _orderCodeLabel, _summaryLabel, _acceptBtn, _rejectBtn
        });
    }

    public void ShowOrder(PendingOrderDto? order)
    {
        if (order is null)
        {
            _currentOrder = null;
            if (Visible) Hide();
            return;
        }

        if (_currentOrder?.OrderId == order.OrderId && Visible)
            return;

        _currentOrder = order;
        _busy = false;
        _acceptBtn.Enabled = true;
        _rejectBtn.Enabled = true;
        _orderCodeLabel.Text = order.OrderCode;
        _summaryLabel.Text = order.Summary;

        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
        Location = new Point(area.Right - Width - 18, area.Top + 18);

        if (!Visible) Show();
    }

    private async Task HandleActionAsync(bool accept)
    {
        if (_busy || _currentOrder is null) return;
        _busy = true;
        _acceptBtn.Enabled = false;
        _rejectBtn.Enabled = false;

        var id = _currentOrder.OrderId;
        try
        {
            if (accept)
                await _onAccept(id);
            else
                await _onReject(id);

            _currentOrder = null;
            Hide();
        }
        catch
        {
            _busy = false;
            _acceptBtn.Enabled = true;
            _rejectBtn.Enabled = true;
        }
    }
}
