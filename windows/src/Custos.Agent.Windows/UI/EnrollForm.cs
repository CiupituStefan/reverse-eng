using System.Drawing;
using System.Net;
using System.Windows.Forms;
using Custos.Agent.Core.Api;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Runtime;

namespace Custos.Agent.Windows.UI;

/// <summary>
/// Enrolment: server URL -> load transparency notice (API 3.2) -> per-scope opt-in checkboxes (all unchecked
/// except the mandatory DEVICE_INFO) -> explicit acceptance -> enrol (API 3.1). Agent rule 1.
/// </summary>
public sealed class EnrollForm : Form
{
    private readonly AgentRuntime _rt;
    private readonly TextBox _server = new() { Width = 420, PlaceholderText = "https://custos.exemplu.ro" };
    private readonly Button _load = new() { Text = "Încarcă nota de informare", AutoSize = true };
    private readonly TextBox _notice = new() { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Height = 180, Width = 640 };
    private readonly FlowLayoutPanel _scopes = new() { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false, Width = 640 };
    private readonly TextBox _code = new() { Width = 140, PlaceholderText = "K7Q2-9MZX", CharacterCasing = CharacterCasing.Upper };
    private readonly TextBox _deviceName = new() { Width = 300, Text = Environment.MachineName };
    private readonly TextBox _acceptedBy = new() { Width = 300, PlaceholderText = "Numele utilizatorului acestui calculator" };
    private readonly TextBox _pin = new() { Width = 420, PlaceholderText = "opțional: SPKI sha256 base64 (pinning certificat)" };
    private readonly CheckBox _accept = new() { AutoSize = true, Text = "Am citit nota de informare și sunt de acord cu monitorizarea categoriilor bifate mai sus." };
    private readonly Button _enroll = new() { Text = "Înrolează dispozitivul", AutoSize = true, Enabled = false };
    private readonly Label _status = new() { AutoSize = true, ForeColor = Color.DarkRed, MaximumSize = new Size(640, 0) };
    private readonly Dictionary<string, CheckBox> _boxes = new();
    private PolicyText? _text;

    public EnrollForm(AgentRuntime runtime, string? prefillServer = null)
    {
        _rt = runtime;
        Text = "Custos — Înrolare dispozitiv";
        AutoScroll = true;
        Size = new Size(720, 820);
        StartPosition = FormStartPosition.CenterScreen;
        Icon = SystemIcons.Shield;
        _server.Text = prefillServer ?? runtime.State.ServerUrl ?? "";

        var root = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(16) };
        root.Controls.Add(Header("Acest program monitorizează în mod TRANSPARENT acest calculator, doar pentru categoriile pe care le alegeți."));
        root.Controls.Add(Row("Server:", _server, _load));
        root.Controls.Add(_notice);
        root.Controls.Add(Header("Alegeți ce poate fi monitorizat (puteți schimba oricând din pictograma din bara de sistem):"));
        root.Controls.Add(_scopes);
        root.Controls.Add(Row("Cod de asociere:", _code));
        root.Controls.Add(Row("Nume dispozitiv:", _deviceName));
        root.Controls.Add(Row("Acceptat de:", _acceptedBy));
        root.Controls.Add(Row("Pin certificat:", _pin));
        root.Controls.Add(_accept);
        root.Controls.Add(_enroll);
        root.Controls.Add(_status);
        Controls.Add(root);

        _load.Click += async (_, _) => await LoadNoticeAsync();
        _accept.CheckedChanged += (_, _) => UpdateEnabled();
        _acceptedBy.TextChanged += (_, _) => UpdateEnabled();
        _code.TextChanged += (_, _) => UpdateEnabled();
        _enroll.Click += async (_, _) => await EnrollAsync();
    }

    private static Label Header(string text) => new() { Text = text, AutoSize = true, MaximumSize = new Size(640, 0), Font = new Font("Segoe UI", 9.5f, FontStyle.Bold), Margin = new Padding(0, 10, 0, 4) };

    private static FlowLayoutPanel Row(string label, params Control[] controls)
    {
        var p = new FlowLayoutPanel { AutoSize = true, WrapContents = false };
        p.Controls.Add(new Label { Text = label, Width = 120, TextAlign = ContentAlignment.MiddleLeft, Height = 26 });
        p.Controls.AddRange(controls);
        return p;
    }

    private async Task LoadNoticeAsync()
    {
        _status.Text = "";
        _load.Enabled = false;
        try
        {
            _text = await _rt.FetchPolicyTextAsync(_server.Text, CancellationToken.None);
            _notice.Text = $"{_text.Title}\r\n(versiunea {_text.PolicyVersion})\r\n\r\n{_text.Body.Replace("\n", "\r\n")}";
            BuildScopeBoxes(_text);
        }
        catch (Exception ex) { _status.Text = "Nu s-a putut încărca nota de informare: " + Describe(ex); }
        finally { _load.Enabled = true; UpdateEnabled(); }
    }

    private void BuildScopeBoxes(PolicyText text)
    {
        _scopes.Controls.Clear();
        _boxes.Clear();
        foreach (var scope in ConsentScopes.All)
        {
            var supported = ConsentScopes.SupportedOnWindows.Contains(scope);
            var serverDesc = text.Scopes.FirstOrDefault(s => s.Scope == scope);
            var cb = new CheckBox
            {
                AutoSize = true,
                Text = (serverDesc?.Title ?? scope) + (supported ? "" : "  (indisponibil pe Windows)"),
                Enabled = supported && scope != ConsentScopes.DeviceInfo,
                Checked = scope == ConsentScopes.DeviceInfo,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            };
            _boxes[scope] = cb;
            _scopes.Controls.Add(cb);
            var desc = ScopeTexts.WhatIsCollected.TryGetValue(scope, out var d) ? d : serverDesc?.Description ?? "";
            if (scope == ConsentScopes.DeviceInfo) desc += " (obligatoriu)";
            _scopes.Controls.Add(new Label { Text = desc, AutoSize = true, MaximumSize = new Size(620, 0), Margin = new Padding(20, 0, 0, 6), ForeColor = Color.DimGray });
        }
    }

    private void UpdateEnabled()
        => _enroll.Enabled = _text != null && _accept.Checked && !string.IsNullOrWhiteSpace(_acceptedBy.Text) && !string.IsNullOrWhiteSpace(_code.Text);

    private async Task EnrollAsync()
    {
        if (_text == null) return;
        _enroll.Enabled = false;
        _status.Text = "Se înrolează…";
        try
        {
            var scopes = _boxes.Where(kv => kv.Value.Checked).Select(kv => kv.Key).ToList();
            var pins = string.IsNullOrWhiteSpace(_pin.Text) ? null : _pin.Text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            await _rt.EnrollAsync(new EnrollmentInput(_server.Text, _code.Text, _deviceName.Text, _acceptedBy.Text, _text.PolicyVersion, scopes, pins), CancellationToken.None);
            MessageBox.Show(this, "Dispozitivul a fost înrolat. Pictograma Custos rămâne vizibilă în bara de sistem cât timp monitorizarea este activă.",
                "Custos", MessageBoxButtons.OK, MessageBoxIcon.Information);
            Close();
        }
        catch (Exception ex)
        {
            _status.Text = "Înrolarea a eșuat: " + Describe(ex);
            UpdateEnabled();
        }
    }

    internal static string Describe(Exception ex) => ex switch
    {
        ApiException { StatusCode: HttpStatusCode.NotFound } => "codul de asociere nu există.",
        ApiException { StatusCode: HttpStatusCode.Conflict, Error.Error: "PolicyVersionMismatch" } => "nota de informare s-a schimbat; reîncărcați-o și citiți-o din nou.",
        ApiException { StatusCode: HttpStatusCode.Conflict } => "codul a fost deja folosit sau a expirat (valabil 15 minute).",
        ApiException { StatusCode: HttpStatusCode.TooManyRequests } => "prea multe încercări; reîncercați peste puțin timp.",
        ApiException a => a.Error?.Message ?? a.Message,
        ApiTransportException t => "serverul nu poate fi contactat (" + t.Message + ").",
        _ => ex.Message,
    };
}
