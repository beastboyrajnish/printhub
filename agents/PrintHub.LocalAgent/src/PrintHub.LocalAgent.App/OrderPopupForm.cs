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

        SuspendLayout();
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        MinimumSize = new Size(348, 162);
        TopMost = true;
        ShowInTaskbar = false;
        BackColor = Color.White;
        Font = new Font("Segoe UI", 9.5F, FontStyle.Regular);

        Paint += (_, e) =>
        {
            using var pen = new Pen(Color.FromArgb(15, 23, 42), 2);
            e.Graphics.DrawRectangle(pen, 1, 1, Width - 3, Height - 3);
        };

        var root = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            Padding = new Padding(16),
            ColumnCount = 1,
            RowCount = 4
        };
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        for (int i = 0; i < 4; i++)
        {
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        }

        _titleLabel = new Label
        {
            Text = "ORDER ID",
            Font = new Font("Segoe UI", 8.5F, FontStyle.Bold),
            ForeColor = Color.FromArgb(100, 116, 139),
            AutoSize = true,
            Margin = new Padding(0, 0, 0, 2)
        };

        _orderCodeLabel = new Label
        {
            Text = "PH-",
            Font = new Font("Segoe UI", 14F, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            MaximumSize = new Size(310, 0),
            Margin = new Padding(0, 0, 0, 4)
        };

        _summaryLabel = new Label
        {
            Text = "",
            Font = new Font("Segoe UI", 9F, FontStyle.Regular),
            ForeColor = Color.FromArgb(71, 85, 105),
            AutoSize = true,
            MaximumSize = new Size(310, 0),
            Margin = new Padding(0, 0, 0, 12)
        };

        var btnGrid = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            ColumnCount = 2,
            RowCount = 1,
            Margin = new Padding(0)
        };
        btnGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        btnGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        btnGrid.RowStyles.Add(new RowStyle(SizeType.AutoSize));

        _acceptBtn = new Button
        {
            Text = "Accept",
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            MinimumSize = new Size(140, 40),
            Padding = new Padding(12, 8, 12, 8),
            BackColor = Color.FromArgb(5, 150, 105),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            Cursor = Cursors.Hand,
            Margin = new Padding(0, 0, 6, 0)
        };
        _acceptBtn.FlatAppearance.BorderSize = 0;
        _acceptBtn.Click += async (_, _) => await HandleActionAsync(true);

        _rejectBtn = new Button
        {
            Text = "Reject",
            Dock = DockStyle.Fill,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            MinimumSize = new Size(140, 40),
            Padding = new Padding(12, 8, 12, 8),
            BackColor = Color.FromArgb(255, 241, 242),
            ForeColor = Color.FromArgb(190, 18, 60),
            FlatStyle = FlatStyle.Flat,
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            Cursor = Cursors.Hand,
            Margin = new Padding(6, 0, 0, 0)
        };
        _rejectBtn.FlatAppearance.BorderColor = Color.FromArgb(253, 164, 175);
        _rejectBtn.FlatAppearance.BorderSize = 1;
        _rejectBtn.Click += async (_, _) => await HandleActionAsync(false);

        btnGrid.Controls.Add(_acceptBtn, 0, 0);
        btnGrid.Controls.Add(_rejectBtn, 1, 0);

        root.Controls.Add(_titleLabel, 0, 0);
        root.Controls.Add(_orderCodeLabel, 0, 1);
        root.Controls.Add(_summaryLabel, 0, 2);
        root.Controls.Add(btnGrid, 0, 3);

        Controls.Add(root);
        ResumeLayout(false);
        PerformLayout();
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

        PerformLayout();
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
