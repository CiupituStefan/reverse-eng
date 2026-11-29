using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.Windows.Forms;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Runtime;

namespace Custos.Agent.Windows.UI;

/// <summary>"Ce se monitorizează" — the main screen: exactly what is collected right now, and what never is.</summary>
public sealed class TransparencyForm : Form
{
    public TransparencyForm(AgentRuntime rt, Action openConsent, Action disconnect)
    {
        Text = "Custos — Ce se monitorizează";
        Size = new Size(720, 640);
        StartPosition = FormStartPosition.CenterScreen;
        Icon = SystemIcons.Shield;

        var text = rt.CachedPolicyText;
        var sb = new StringBuilder();
        sb.AppendLine(rt.Status switch
        {
            AgentStatus.Active => $"Monitorizare ACTIVĂ. Server: {rt.State.ServerUrl}",
            AgentStatus.Disconnected => "Dispozitiv DECONECTAT. Nu se colectează nimic.",
            _ => "Dispozitivul nu este înrolat. Nu se colectează nimic.",
        });
        if (rt.State.AcceptedBy != null) sb.AppendLine($"Consimțământ acordat de: {rt.State.AcceptedBy} (nota de informare {rt.State.ConsentPolicyVersion})");
        sb.AppendLine();
        var eff = rt.Gate.Effective;
        sb.AppendLine("SE COLECTEAZĂ ACUM:");
        if (eff.Count == 0) sb.AppendLine("  (nimic)");
        foreach (var s in ConsentScopes.SupportedOnWindows.Where(eff.Contains))
        {
            sb.AppendLine($"  • {ScopeTexts.Title(s, text)}");
            sb.AppendLine($"      {ScopeTexts.WhatIsCollected[s]}");
        }
        if (eff.Contains(ConsentScopes.Files))
        {
            sb.AppendLine();
            sb.AppendLine("Foldere monitorizate (aprobate de administrator):");
            foreach (var f in rt.Policy?.WatchedFolders ?? Array.Empty<string>()) sb.AppendLine($"  - {f}");
        }
        sb.AppendLine();
        sb.AppendLine("NU se colectează (consimțământ neacordat):");
        foreach (var s in ConsentScopes.SupportedOnWindows.Where(s => !eff.Contains(s))) sb.AppendLine($"  ◦ {ScopeTexts.Title(s, text)}");
        sb.AppendLine();
        sb.AppendLine("NU SE COLECTEAZĂ NICIODATĂ:");
        foreach (var n in ScopeTexts.NeverCollected) sb.AppendLine($"  ✗ {n}");
        sb.AppendLine();
        sb.AppendLine("Puteți schimba consimțământul sau deconecta dispozitivul oricând. Dezinstalarea se face normal, din Setări › Aplicații.");

        var box = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill, Text = sb.ToString().Replace("\n", "\r\n").Replace("\r\r", "\r"), Font = new Font("Segoe UI", 9.5f) };
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, AutoSize = true, Padding = new Padding(8) };
        var notice = new Button { Text = "Nota de informare completă", AutoSize = true, Enabled = text != null };
        notice.Click += (_, _) => new TextViewerForm($"{text!.Title} (v{text.PolicyVersion})", text.Body).Show(this);
        var consent = new Button { Text = "Schimbă consimțământul", AutoSize = true, Enabled = rt.Status == AgentStatus.Active };
        consent.Click += (_, _) => { Close(); openConsent(); };
        var disc = new Button { Text = "Deconectează", AutoSize = true, Enabled = rt.Status == AgentStatus.Active };
        disc.Click += (_, _) => { Close(); disconnect(); };
        buttons.Controls.AddRange(new Control[] { notice, consent, disc });
        Controls.Add(box);
        Controls.Add(buttons);
    }
}

public sealed class TextViewerForm : Form
{
    public TextViewerForm(string title, string body)
    {
        Text = title;
        Size = new Size(700, 600);
        StartPosition = FormStartPosition.CenterParent;
        Controls.Add(new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill, Text = body.Replace("\r\n", "\n").Replace("\n", "\r\n") });
    }
}

/// <summary>"Schimbă consimțământul" — PUT /device/consent. Withdrawals apply locally immediately.</summary>
public sealed class ConsentForm : Form
{
    public ConsentForm(AgentRuntime rt)
    {
        Text = "Custos — Schimbă consimțământul";
        Size = new Size(680, 640);
        StartPosition = FormStartPosition.CenterScreen;
        Icon = SystemIcons.Shield;
        var text = rt.CachedPolicyText;
        var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(16) };
        var boxes = new Dictionary<string, CheckBox>();
        foreach (var s in ConsentScopes.SupportedOnWindows)
        {
            var cb = new CheckBox
            {
                Text = ScopeTexts.Title(s, text) + (s == ConsentScopes.DeviceInfo ? " (obligatoriu)" : ""),
                Checked = rt.State.LocalScopes.Contains(s),
                Enabled = s != ConsentScopes.DeviceInfo,
                AutoSize = true,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            };
            boxes[s] = cb;
            panel.Controls.Add(cb);
            panel.Controls.Add(new Label { Text = ScopeTexts.WhatIsCollected[s], AutoSize = true, MaximumSize = new Size(600, 0), Margin = new Padding(20, 0, 0, 6), ForeColor = Color.DimGray });
        }
        panel.Controls.Add(new Label { AutoSize = true, MaximumSize = new Size(600, 0), Margin = new Padding(0, 10, 0, 0),
            Text = "Debifarea oprește imediat colectarea și șterge datele încă netrimise din acea categorie. Categoriile nou bifate devin active după confirmarea serverului." });
        var status = new Label { AutoSize = true, ForeColor = Color.DarkRed, MaximumSize = new Size(600, 0) };
        var save = new Button { Text = "Salvează", AutoSize = true };
        save.Click += async (_, _) =>
        {
            save.Enabled = false;
            try
            {
                await rt.ChangeConsentAsync(boxes.Where(b => b.Value.Checked).Select(b => b.Key).ToList(), CancellationToken.None);
                Close();
            }
            catch (Exception ex)
            {
                status.Text = "Modificarea s-a aplicat pe acest calculator, dar serverul nu a confirmat: " + EnrollForm.Describe(ex);
                save.Enabled = true;
            }
        };
        panel.Controls.Add(save);
        panel.Controls.Add(status);
        Controls.Add(panel);
    }
}

/// <summary>Diagnostics: runtime status, collectors, queue, permission probes and the (payload-free) log tail.</summary>
public sealed class DiagnosticsForm : Form
{
    private readonly AgentRuntime _rt;
    private readonly RingBufferLog _log;
    private readonly string _dataDir;
    private readonly TextBox _box = new() { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, Dock = DockStyle.Fill, Font = new Font("Consolas", 9f), WordWrap = false };
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 2000 };

    public DiagnosticsForm(AgentRuntime rt, RingBufferLog log, string dataDir)
    {
        _rt = rt;
        _log = log;
        _dataDir = dataDir;
        Text = "Custos — Diagnostic";
        Size = new Size(900, 640);
        StartPosition = FormStartPosition.CenterScreen;
        Icon = SystemIcons.Shield;
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, AutoSize = true, Padding = new Padding(8) };
        var sync = new Button { Text = "Sincronizează acum", AutoSize = true };
        sync.Click += (_, _) => _rt.RequestSync();
        var open = new Button { Text = "Deschide folderul de date", AutoSize = true };
        open.Click += (_, _) => Process.Start(new ProcessStartInfo("explorer.exe", $"\"{_dataDir}\"") { UseShellExecute = true });
        buttons.Controls.AddRange(new Control[] { sync, open });
        Controls.Add(_box);
        Controls.Add(buttons);
        _timer.Tick += (_, _) => Render();
        Shown += (_, _) => { Render(); _timer.Start(); };
        FormClosed += (_, _) => _timer.Dispose();
    }

    private void Render()
    {
        var sb = new StringBuilder();
        sb.AppendLine($"Stare:            {_rt.Status}");
        sb.AppendLine($"Versiune agent:   {Custos.Agent.Core.Api.AgentInfo.Version}");
        sb.AppendLine($"Server:           {_rt.State.ServerUrl}");
        sb.AppendLine($"Device ID:        {_rt.State.DeviceId}");
        sb.AppendLine($"Politică:         v{_rt.Policy?.Version} (heartbeat {_rt.State.HeartbeatIntervalSec}s)");
        sb.AppendLine($"Consimțământ local:  {string.Join(", ", _rt.State.LocalScopes)}");
        sb.AppendLine($"Consimțământ efectiv: {string.Join(", ", _rt.Gate.Effective.OrderBy(x => x))}");
        sb.AppendLine($"Ultimul heartbeat: {_rt.LastHeartbeatAt:u}");
        sb.AppendLine($"Ultima încărcare:  {_rt.LastUpload?.Outcome} (+{_rt.LastUpload?.Uploaded}, aruncate {_rt.LastUpload?.Dropped}) {_rt.LastUpload?.Message}");
        sb.AppendLine($"Coadă locală:      {_rt.Queue.Count} evenimente (max 50 000 / 7 zile; eliminate pentru limită: {_rt.Queue.DroppedForBounds})");
        sb.AppendLine($"Evenimente:        acceptate {_rt.Sink.Accepted}, respinse fără consimțământ {_rt.Sink.DroppedNoConsent}, prea mari {_rt.Sink.DroppedTooLarge}");
        sb.AppendLine($"Ultima eroare:     {_rt.LastError}");
        sb.AppendLine();
        sb.AppendLine("Colectoare:");
        foreach (var c in _rt.Collectors)
            sb.AppendLine($"  {c.Name,-22} scope={string.Join("|", c.Scopes),-28} disponibil={c.IsAvailable,-5} rulează={c.IsRunning,-5} {c.LastError}");
        sb.AppendLine();
        sb.AppendLine("Permisiuni raportate serverului:");
        foreach (var p in _rt.BuildPermissions()) sb.AppendLine($"  {p.Name,-34} {p.State}");
        sb.AppendLine();
        sb.AppendLine("Jurnal (fără date colectate):");
        foreach (var e in _log.Snapshot().TakeLast(80)) sb.AppendLine($"  {e.At:HH:mm:ss} {e.Level,-5} {e.Message}");
        _box.Text = sb.ToString().Replace("\r\n", "\n").Replace("\n", "\r\n");
    }
}
