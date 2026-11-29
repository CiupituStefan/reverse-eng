using System.Drawing;
using System.Windows.Forms;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Windows.UI;

/// <summary>
/// User-visible notices. The screenshot notice uses BOTH a tray balloon (becomes a Windows toast) and a
/// topmost on-screen banner, because Focus Assist / Do-Not-Disturb can silently suppress toasts.
/// </summary>
public sealed class TrayNotifier : INotifier
{
    private readonly NotifyIcon _icon;
    private readonly Control _ui;

    public TrayNotifier(NotifyIcon icon, Control uiThreadMarshal)
    {
        _icon = icon;
        _ui = uiThreadMarshal;
    }

    public async Task ShowCaptureNoticeAsync(CancellationToken ct)
    {
        var shown = new TaskCompletionSource();
        _ui.BeginInvoke(() =>
        {
            _icon.ShowBalloonTip(8000, "Captură de ecran",
                "Administratorul a solicitat o captură de ecran. Aceasta se realizează acum.", ToolTipIcon.Warning);
            var overlay = new CaptureNoticeOverlay();
            overlay.Shown += (_, _) => shown.TrySetResult();
            overlay.Show();
        });
        await shown.Task.WaitAsync(TimeSpan.FromSeconds(10), ct);
        // Give the user a moment to see the banner before the capture happens.
        await Task.Delay(TimeSpan.FromSeconds(2), ct);
    }

    public void ShowMessage(string title, string body)
        => _ui.BeginInvoke(() => _icon.ShowBalloonTip(10000, string.IsNullOrWhiteSpace(title) ? "Custos" : title, string.IsNullOrWhiteSpace(body) ? " " : body, ToolTipIcon.Info));
}

/// <summary>Top-most, non-activating red banner shown during a screenshot. It is deliberately included in the screenshot.</summary>
public sealed class CaptureNoticeOverlay : Form
{
    private readonly System.Windows.Forms.Timer _close = new() { Interval = 8000 };

    public CaptureNoticeOverlay()
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(180, 20, 30);
        ForeColor = Color.White;
        Size = new Size(460, 90);
        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
        Location = new Point(area.Right - Width - 16, area.Bottom - Height - 16);
        Controls.Add(new Label
        {
            Dock = DockStyle.Fill,
            Font = new Font("Segoe UI", 11f, FontStyle.Bold),
            TextAlign = ContentAlignment.MiddleCenter,
            Text = "CAPTURĂ DE ECRAN ÎN CURS\nsolicitată de administrator prin Custos",
        });
        _close.Tick += (_, _) => { _close.Stop(); Close(); };
        _close.Start();
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            const int WS_EX_TOPMOST = 0x8, WS_EX_NOACTIVATE = 0x08000000;
            var cp = base.CreateParams;
            cp.ExStyle |= WS_EX_TOPMOST | WS_EX_NOACTIVATE;
            return cp;
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _close.Dispose();
        base.Dispose(disposing);
    }
}
