using System.Drawing;
using System.Windows.Forms;
using Custos.Agent.Core.Runtime;
using Custos.Agent.Windows.UI;

namespace Custos.Agent.Windows;

/// <summary>
/// The always-visible tray icon. While the process runs the icon is shown; there is no hidden mode.
/// Menu: "Ce se monitorizează", "Schimbă consimțământul", "Deconectează" (+ Diagnostic, Sincronizează, Ieșire).
/// </summary>
public sealed class TrayApplicationContext : ApplicationContext
{
    private readonly NotifyIcon _icon;
    private readonly Control _ui;
    private readonly AgentRuntime _rt;
    private readonly RingBufferLog _log;
    private readonly string _dataDir;
    private readonly CancellationTokenSource _cts = new();
    private readonly ToolStripMenuItem _what, _consent, _disconnect, _enroll, _sync;
    private Task? _loop;

    public NotifyIcon Icon => _icon;
    public Control UiMarshal => _ui;

    public TrayApplicationContext(Func<TrayApplicationContext, AgentRuntime> runtimeFactory, RingBufferLog log, string dataDir, bool startedAtLogon)
    {
        _log = log;
        _dataDir = dataDir;
        _ui = new Control();
        _ui.CreateControl(); // binds BeginInvoke to this (UI) thread

        _what = new ToolStripMenuItem("Ce se monitorizează", null, (_, _) => ShowTransparency());
        _consent = new ToolStripMenuItem("Schimbă consimțământul", null, (_, _) => ShowConsent());
        _disconnect = new ToolStripMenuItem("Deconectează", null, async (_, _) => await DisconnectAsync());
        _enroll = new ToolStripMenuItem("Înrolare…", null, (_, _) => ShowEnroll());
        _sync = new ToolStripMenuItem("Sincronizează acum", null, (_, _) => _rt!.RequestSync());
        var menu = new ContextMenuStrip();
        menu.Items.AddRange(new ToolStripItem[]
        {
            _what, _consent, _disconnect, new ToolStripSeparator(), _enroll, _sync,
            new ToolStripMenuItem("Diagnostic", null, (_, _) => new DiagnosticsForm(_rt!, _log, _dataDir).Show()),
            new ToolStripSeparator(),
            new ToolStripMenuItem("Ieșire (oprește monitorizarea)", null, (_, _) => ExitThread()),
        });

        _icon = new NotifyIcon { Icon = SystemIcons.Shield, Visible = true, ContextMenuStrip = menu, Text = "Custos" };
        _icon.DoubleClick += (_, _) => { if (_rt!.Status == AgentStatus.NotEnrolled) ShowEnroll(); else ShowTransparency(); };

        _rt = runtimeFactory(this);
        _rt.StatusChanged += () => _ui.BeginInvoke(UpdateMenu);
        UpdateMenu();
        _loop = Task.Run(() => _rt.RunAsync(_cts.Token));

        if (_rt.Status == AgentStatus.NotEnrolled)
        {
            if (startedAtLogon)
                _icon.ShowBalloonTip(8000, "Custos", "Agentul nu este înrolat și nu colectează nimic. Faceți dublu-clic pentru înrolare.", ToolTipIcon.Info);
            else ShowEnroll();
        }
        else if (_rt.Status == AgentStatus.Active && startedAtLogon)
        {
            _icon.ShowBalloonTip(5000, "Custos", "Monitorizarea transparentă este activă. Clic dreapta pe pictogramă pentru detalii.", ToolTipIcon.Info);
        }
    }

    private void UpdateMenu()
    {
        var active = _rt.Status == AgentStatus.Active;
        _consent.Enabled = active;
        _disconnect.Enabled = active;
        _sync.Enabled = active;
        _enroll.Visible = !active;
        _icon.Text = _rt.Status switch
        {
            AgentStatus.Active => "Custos – monitorizare activă",
            AgentStatus.Disconnected => "Custos – deconectat (nu colectează)",
            _ => "Custos – neînrolat (nu colectează)",
        };
    }

    public void ShowMain()
    {
        if (_rt.Status == AgentStatus.NotEnrolled) ShowEnroll(); else ShowTransparency();
    }

    private void ShowTransparency() => new TransparencyForm(_rt, ShowConsent, () => _ = DisconnectAsync()).Show();
    private void ShowConsent() => new ConsentForm(_rt).Show();

    private void ShowEnroll()
    {
        if (_rt.Status == AgentStatus.Disconnected)
        {
            if (MessageBox.Show("Dispozitivul este deconectat. Doriți să îl înrolați din nou?", "Custos", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
            _rt.ResetToNotEnrolled();
        }
        new EnrollForm(_rt).Show();
    }

    private async Task DisconnectAsync()
    {
        if (MessageBox.Show("Deconectați acest dispozitiv de la Custos?\n\nMonitorizarea se oprește imediat, datele locale sunt șterse, iar administratorul este notificat.",
                "Custos — Deconectare", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
        var confirmed = await _rt.DisconnectAsync(CancellationToken.None);
        if (!confirmed)
            MessageBox.Show("Datele locale au fost șterse și monitorizarea s-a oprit, dar serverul nu a putut fi contactat pentru confirmare.",
                "Custos", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    protected override void ExitThreadCore()
    {
        _cts.Cancel();
        try { _loop?.Wait(TimeSpan.FromSeconds(3)); } catch (AggregateException) { }
        try { _rt.DisposeAsync().AsTask().Wait(TimeSpan.FromSeconds(8)); } catch (AggregateException) { }
        _icon.Visible = false;
        _icon.Dispose();
        base.ExitThreadCore();
    }
}
