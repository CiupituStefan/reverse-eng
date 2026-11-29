using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using System.Text.Json.Nodes;
using Custos.Agent.Core.Api;
using Custos.Agent.Core.Commands;
using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;
using Custos.Agent.Core.Runtime;
using Custos.Agent.Core.Storage;
using Custos.Agent.Core.Upload;

namespace Custos.Agent.Core.Tests;

public class CommandDispatcherTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 12, 0, 0, TimeSpan.Zero);

    private static DeviceCommand Cmd(string type, DateTimeOffset? expires = null)
        => new(Guid.NewGuid().ToString(), type, new JsonObject(), T0, expires ?? T0.AddHours(24));

    private sealed class Harness
    {
        public readonly List<string> Order = new();
        public readonly ConsentGate Gate = new();
        public readonly FakeNotifier Notifier;
        public readonly FakeCapture Capture;
        public DevicePolicy Policy = new() { ScreenshotOnDemand = true };
        public int Uploads;
        public readonly FakeTime Time = new(T0);
        public readonly CommandDispatcher Dispatcher;

        public Harness(params string[] scopes)
        {
            Notifier = new FakeNotifier(Order);
            Capture = new FakeCapture(Order);
            Gate.Update(scopes, scopes);
            Dispatcher = new CommandDispatcher(Time);
            var h = new ScreenshotCommandHandler(Gate, () => Policy, Notifier, Capture, (img, at, id, ct) =>
            {
                Uploads++;
                Order.Add("upload");
                return Task.FromResult("shot-1");
            }, Time);
            Dispatcher.Register(CommandTypes.CaptureScreenshot, h.HandleAsync);
        }
    }

    [Fact]
    public async Task Screenshot_refused_without_SCREENSHOTS_scope_and_nothing_captured()
    {
        var h = new Harness("DEVICE_INFO", "APP_USAGE");
        var r = await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.CaptureScreenshot), CancellationToken.None);
        Assert.Equal("FAILED", r.Status);
        Assert.Contains("SCREENSHOTS", r.Message);
        Assert.Equal(0, h.Capture.Captures);
        Assert.Equal(0, h.Notifier.CaptureNotices);
        Assert.Equal(0, h.Uploads);
    }

    [Fact]
    public async Task Screenshot_refused_when_policy_disables_on_demand()
    {
        var h = new Harness("DEVICE_INFO", "SCREENSHOTS") { Policy = new DevicePolicy { ScreenshotOnDemand = false } };
        var r = await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.CaptureScreenshot), CancellationToken.None);
        Assert.Equal("FAILED", r.Status);
        Assert.Equal(0, h.Capture.Captures);
    }

    [Fact]
    public async Task Screenshot_shows_notice_before_capture_then_uploads()
    {
        var h = new Harness("DEVICE_INFO", "SCREENSHOTS");
        var r = await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.CaptureScreenshot), CancellationToken.None);
        Assert.Equal("SUCCEEDED", r.Status);
        Assert.Equal(new[] { "notice", "capture", "upload" }, h.Order);
        Assert.Equal("shot-1", r.Data!["screenshotId"]!.GetValue<string>());
    }

    [Fact]
    public async Task Screenshot_rate_limited()
    {
        var h = new Harness("DEVICE_INFO", "SCREENSHOTS");
        Assert.Equal("SUCCEEDED", (await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.CaptureScreenshot), CancellationToken.None)).Status);
        h.Time.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal("FAILED", (await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.CaptureScreenshot), CancellationToken.None)).Status);
        h.Time.Advance(TimeSpan.FromSeconds(30));
        Assert.Equal("SUCCEEDED", (await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.CaptureScreenshot), CancellationToken.None)).Status);
        Assert.Equal(2, h.Capture.Captures);
    }

    [Fact]
    public async Task Expired_and_unsupported_commands_fail()
    {
        var h = new Harness("DEVICE_INFO", "SCREENSHOTS");
        var expired = await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.CaptureScreenshot, T0.AddSeconds(-1)), CancellationToken.None);
        Assert.Equal("FAILED", expired.Status);
        Assert.Equal(0, h.Capture.Captures);
        var locate = await h.Dispatcher.DispatchAsync(Cmd(CommandTypes.LocateNow), CancellationToken.None);
        Assert.Equal("FAILED", locate.Status);
        Assert.Contains("not supported", locate.Message);
    }

    [Fact]
    public async Task Handler_exception_becomes_FAILED_result()
    {
        var d = new CommandDispatcher();
        d.Register("SYNC_NOW", (_, _) => throw new InvalidOperationException("boom"));
        var r = await d.DispatchAsync(Cmd("SYNC_NOW"), CancellationToken.None);
        Assert.Equal("FAILED", r.Status);
        Assert.Contains("boom", r.Message);
    }
}

public class AgentRuntimeTests : IDisposable
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 12, 0, 0, TimeSpan.Zero);
    private readonly TempDir _dir = new();
    private readonly FakeHttpHandler _http = new();
    private readonly InMemorySecretStore _secrets = new();
    private readonly FakeNotifier _notifier = new();
    private readonly FakeForeground _fg = new();
    private readonly FakeUsbSource _usb = new();
    private readonly FakeFileWatcherFactory _files = new();
    private readonly FakeTime _time = new(T0);
    private readonly List<string> _order = new();

    public void Dispose() => _dir.Dispose();

    private AgentRuntime NewRuntime() => new(
        new AgentRuntimeOptions { DataDirectory = _dir.Path, HandlerFactory = _ => _http },
        new AgentPlatform
        {
            Secrets = _secrets, Notifier = _notifier, DeviceInfo = new FakeDeviceInfo(), Foreground = _fg, Usb = _usb,
            Files = _files, Screen = new FakeCapture(_order),
        },
        NullLog.Instance, _time);

    private static EnrollmentInput Input(params string[] scopes)
        => new(Fixtures.Server, "k7q2-9mzx", "PC-ANA", "Ana Popescu", "2026-11-01", scopes);

    private async Task<AgentRuntime> EnrolledAsync(string scopesJson = """["DEVICE_INFO","APP_USAGE","USB","SCREENSHOTS","FILES"]""")
    {
        _http.OnJson("POST", "/device/enroll", HttpStatusCode.Created, Fixtures.EnrollJson(Fixtures.PolicyJson(scopesJson)));
        _http.On("POST", "/device/events", r => FakeHttpHandler.Json(HttpStatusCode.Accepted,
            $$"""{"accepted":{{JsonDocument.Parse(r.Body).RootElement.GetProperty("events").GetArrayLength()}},"duplicates":0}"""));
        var rt = NewRuntime();
        var scopes = JsonSerializer.Deserialize<string[]>(scopesJson)!;
        await rt.EnrollAsync(Input(scopes), CancellationToken.None);
        return rt;
    }

    [Theory]
    [InlineData("k7q2-9mzx", "K7Q29MZX")]
    [InlineData(" K7Q2 9MZX ", "K7Q29MZX")]
    public void Pairing_code_is_normalised(string input, string expected) => Assert.Equal(expected, AgentRuntime.NormalizePairingCode(input));

    [Theory]
    [InlineData("K7Q2-9MZ")]     // too short
    [InlineData("K7Q2-9MZ1")]    // '1' is not in [A-Z2-9]
    [InlineData("K7Q2-9MZ0")]    // '0' is not in [A-Z2-9]
    [InlineData("K7Q2-9MZXY")]   // too long
    public void Pairing_code_validation_rejects(string code)
        => Assert.Throws<ArgumentException>(() => AgentRuntime.NormalizePairingCode(code));

    [Fact]
    public async Task Enroll_requires_DEVICE_INFO_and_rejects_unsupported_scopes()
    {
        await using var rt = NewRuntime();
        await Assert.ThrowsAsync<ArgumentException>(() => rt.EnrollAsync(Input("APP_USAGE"), CancellationToken.None));
        await Assert.ThrowsAsync<ArgumentException>(() => rt.EnrollAsync(Input("DEVICE_INFO", "LOCATION"), CancellationToken.None));
        Assert.Empty(_http.Requests);
    }

    [Fact]
    public async Task Enroll_stores_token_policy_and_starts_only_consented_collectors()
    {
        await using var rt = await EnrolledAsync("""["DEVICE_INFO","USB"]""");
        Assert.Equal(AgentStatus.Active, rt.Status);
        Assert.Equal("tok_abc123", _secrets.Get(SecretKeys.DeviceToken));
        Assert.Equal("7c9e6679-7425-40de-944b-e07fc1f90ae7", rt.State.DeviceId);
        Assert.True(_usb.Started);
        Assert.False(rt.Collectors.Single(c => c.Name == "FILE_WATCHER").IsRunning);
        Assert.False(rt.Collectors.Single(c => c.Name == "FOREGROUND_APP").IsRunning);
        Assert.Empty(_files.Watchers);
        var enroll = JsonDocument.Parse(_http.To("POST", "/device/enroll").Single().Body).RootElement;
        Assert.Equal("K7Q29MZX", enroll.GetProperty("pairingCode").GetString());
        Assert.Equal(64, enroll.GetProperty("hardwareId").GetString()!.Length); // hashed, not raw
        Assert.DoesNotContain("machine-guid-123", _http.Requests[0].Body);

        // State survives restart (token in secret store, state on disk).
        await rt.DisposeAsync();
        await using var rt2 = NewRuntime();
        Assert.Equal(AgentStatus.Active, rt2.Status);
        Assert.True(rt2.Gate.IsScopeGranted("USB"));
    }

    [Fact]
    public async Task Collected_events_flow_through_queue_to_server()
    {
        await using var rt = await EnrolledAsync();
        _usb.Raise(new UsbChange("CONNECTED", "SanDisk Ultra", @"USB\VID_0781&PID_5581\4C530001230724117465", T0));
        _usb.Raise(new UsbChange("CONNECTED", "iface", @"USB\VID_0781&PID_5581&MI_00\6&1&0", T0)); // filtered
        var watcher = Assert.Single(_files.Watchers);
        Assert.Equal(@"C:\Users\Ana\Documents", watcher.Root);
        watcher.Raise(new RawFileEvent("CREATED", @"C:\Users\Ana\Documents\tema.docx", null, T0));
        watcher.Raise(new RawFileEvent("CREATED", @"C:\Users\Ana\Desktop\secret.txt", null, T0)); // outside -> dropped

        var r = await rt.UploadOnceAsync(CancellationToken.None);
        Assert.Equal(DrainOutcome.Uploaded, r.Outcome);
        var body = _http.To("POST", "/device/events").Last().Body;
        Assert.Contains("\"USB\"", body);
        Assert.Contains("4C530001230724117465", body);
        Assert.Contains("tema.docx", body);
        Assert.DoesNotContain("secret.txt", body);
        Assert.DoesNotContain("iface", body);
        Assert.Equal(0, rt.Queue.Count);
    }

    [Fact]
    public async Task Usage_samples_become_APP_USAGE_events()
    {
        await using var rt = await EnrolledAsync();
        var usage = (UsageCollector)rt.Collectors.Single(c => c.Name == "FOREGROUND_APP");
        _fg.Current = new ForegroundApp("chrome.exe", "Google Chrome");
        for (int i = 0; i <= 12; i++) usage.Tick(T0.AddSeconds(5 * i));
        _fg.Current = null;
        usage.Tick(T0.AddSeconds(65));
        var queued = rt.Queue.PeekBatch(100).Select(q => q.Event).Where(e => e.Type == "APP_USAGE").ToList();
        var e = Assert.Single(queued);
        Assert.Equal(65, e.Data["durationSec"]!.GetValue<int>());
        Assert.Equal("chrome.exe", e.Data["packageName"]!.GetValue<string>());
        Assert.Equal(T0.AddSeconds(65), e.EndedAt);
    }

    [Fact]
    public async Task Heartbeat_refreshes_policy_and_runs_commands_with_results()
    {
        await using var rt = await EnrolledAsync();
        _http.OnJson("POST", "/device/heartbeat", HttpStatusCode.OK, """{"serverTime":"2026-11-29T12:00:00.000Z","pendingCommands":2,"policyVersion":2,"heartbeatIntervalSec":120}""");
        _http.OnJson("GET", "/device/policy", HttpStatusCode.OK, Fixtures.PolicyJson(version: 2, watched: """["D:\\Scoala"]"""));
        _http.OnJson("GET", "/device/commands", HttpStatusCode.OK, """
            {"commands":[
              {"id":"c1","type":"CAPTURE_SCREENSHOT","payload":{},"createdAt":"2026-11-29T11:59:00.000Z","expiresAt":"2026-11-30T11:59:00.000Z"},
              {"id":"c2","type":"SHOW_MESSAGE","payload":{"title":"Salut","body":"Cina e gata"},"createdAt":"2026-11-29T11:59:00.000Z","expiresAt":"2026-11-30T11:59:00.000Z"}]}
            """);
        _http.OnJson("POST", "/device/screenshots", HttpStatusCode.Created, """{"id":"shot-9"}""");
        _http.On("POST", "/result", _ => new HttpResponseMessage(HttpStatusCode.OK));

        await rt.HeartbeatOnceAsync(CancellationToken.None);

        var hb = JsonDocument.Parse(_http.To("POST", "/device/heartbeat").Single().Body).RootElement;
        Assert.Equal("WIFI", hb.GetProperty("network").GetString());
        Assert.Equal(0.8, hb.GetProperty("battery").GetProperty("level").GetDouble());
        Assert.Contains(hb.GetProperty("permissions").EnumerateArray(), p => p.GetProperty("name").GetString() == "USB_PNP_EVENTS" && p.GetProperty("state").GetString() == "GRANTED");
        Assert.Equal(2, rt.Policy!.Version);
        Assert.Equal(120, rt.State.HeartbeatIntervalSec);
        Assert.Equal(@"D:\Scoala", _files.Watchers.Last().Root);
        Assert.True(_files.Watchers[0].Disposed);

        Assert.Equal(1, _notifier.CaptureNotices);
        Assert.Contains(_notifier.Messages, m => m.Title == "Salut" && m.Body == "Cina e gata");
        var results = _http.Requests.Where(r => r.PathAndQuery.EndsWith("/result")).ToList();
        Assert.Equal(2, results.Count);
        Assert.Contains("/device/commands/c1/result", results[0].PathAndQuery);
        Assert.Contains("SUCCEEDED", results[0].Body);
        Assert.Contains("shot-9", results[0].Body);
        Assert.Single(rt.Queue.PeekBatch(100), q => q.Event.Type == "BATTERY");
    }

    [Fact]
    public async Task Screenshot_command_is_refused_end_to_end_without_scope()
    {
        await using var rt = await EnrolledAsync("""["DEVICE_INFO","USB"]""");
        _http.OnJson("GET", "/device/commands", HttpStatusCode.OK,
            """{"commands":[{"id":"c1","type":"CAPTURE_SCREENSHOT","payload":{},"createdAt":"2026-11-29T11:59:00.000Z","expiresAt":"2026-11-30T11:59:00.000Z"}]}""");
        _http.On("POST", "/result", _ => new HttpResponseMessage(HttpStatusCode.OK));
        await rt.ProcessCommandsAsync(CancellationToken.None);
        Assert.Equal(0, _notifier.CaptureNotices);
        Assert.Empty(_order);
        Assert.Empty(_http.To("POST", "/device/screenshots"));
        Assert.Contains("FAILED", _http.Requests.Single(r => r.PathAndQuery.EndsWith("/result")).Body);
    }

    [Fact]
    public async Task Gone_on_heartbeat_stops_collection_and_wipes_token_and_queue()
    {
        var rt = await EnrolledAsync();
        _usb.Raise(new UsbChange("CONNECTED", "Stick", @"USB\VID_0781&PID_5581\ABC", T0));
        Assert.True(rt.Queue.Count > 0);
        _http.On("POST", "/device/heartbeat", _ => FakeHttpHandler.Error(HttpStatusCode.Gone, "Gone", "Device revoked"));

        await Assert.ThrowsAsync<DeviceRevokedException>(() => rt.HeartbeatOnceAsync(CancellationToken.None));

        Assert.Equal(AgentStatus.Disconnected, rt.Status);
        Assert.Null(_secrets.Get(SecretKeys.DeviceToken));
        Assert.Equal(0, rt.Queue.Count);
        Assert.False(_usb.Started);
        Assert.All(rt.Collectors, c => Assert.False(c.IsRunning));
        Assert.Contains(_notifier.Messages, m => m.Body.Contains("deconectat"));
        _usb.Raise(new UsbChange("CONNECTED", "Stick2", @"USB\VID_0781&PID_5581\DEF", T0)); // must not be collected
        Assert.Equal(0, rt.Queue.Count);
        await rt.DisposeAsync();

        await using var again = NewRuntime();
        Assert.Equal(AgentStatus.Disconnected, again.Status);
        Assert.False(File.Exists(Path.Combine(_dir.Path, "policy.json")));
    }

    [Fact]
    public async Task Gone_on_upload_also_wipes()
    {
        await using var rt = await EnrolledAsync();
        _usb.Raise(new UsbChange("CONNECTED", "Stick", @"USB\VID_0781&PID_5581\ABC", T0));
        _http.On("POST", "/device/events", _ => FakeHttpHandler.Error(HttpStatusCode.Gone, "Gone", "Device revoked"));
        var r = await rt.UploadOnceAsync(CancellationToken.None);
        Assert.Equal(DrainOutcome.Revoked, r.Outcome);
        Assert.Equal(AgentStatus.Disconnected, rt.Status);
        Assert.Null(_secrets.Get(SecretKeys.DeviceToken));
        Assert.Equal(0, rt.Queue.Count);
    }

    [Fact]
    public async Task Withdrawing_consent_stops_collector_purges_queue_and_tells_server()
    {
        await using var rt = await EnrolledAsync();
        _usb.Raise(new UsbChange("CONNECTED", "Stick", @"USB\VID_0781&PID_5581\ABC", T0));
        _http.On("PUT", "/device/consent", _ => new HttpResponseMessage(HttpStatusCode.OK));
        _http.OnJson("GET", "/device/policy", HttpStatusCode.OK, Fixtures.PolicyJson("""["DEVICE_INFO","APP_USAGE","SCREENSHOTS","FILES"]""", version: 2));

        await rt.ChangeConsentAsync(new[] { "DEVICE_INFO", "APP_USAGE", "SCREENSHOTS", "FILES" }, CancellationToken.None);

        Assert.False(_usb.Started);
        Assert.DoesNotContain(rt.Queue.PeekBatch(100), q => q.Event.Type == "USB");
        var put = JsonDocument.Parse(_http.To("PUT", "/device/consent").Single().Body).RootElement;
        Assert.Equal("2026-11-01", put.GetProperty("policyVersion").GetString());
        Assert.Equal("Ana Popescu", put.GetProperty("acceptedBy").GetString());
        Assert.DoesNotContain(put.GetProperty("scopes").EnumerateArray(), s => s.GetString() == "USB");
    }

    [Fact]
    public async Task Consent_withdrawal_applies_locally_even_if_server_unreachable()
    {
        await using var rt = await EnrolledAsync();
        _http.On("PUT", "/device/consent", _ => FakeHttpHandler.Error(HttpStatusCode.ServiceUnavailable, "Service Unavailable", "down"));
        await Assert.ThrowsAsync<ApiException>(() => rt.ChangeConsentAsync(new[] { "DEVICE_INFO" }, CancellationToken.None));
        Assert.False(_usb.Started);
        Assert.All(rt.Collectors, c => Assert.False(c.IsRunning));
        Assert.Equal(new[] { "DEVICE_INFO" }, rt.State.LocalScopes);
    }

    [Fact]
    public async Task Server_consent_without_local_consent_collects_nothing()
    {
        // Server policy lists NETWORK, but the user never ticked it locally.
        await using var rt = await EnrolledAsync("""["DEVICE_INFO","USB"]""");
        _http.OnJson("GET", "/device/policy", HttpStatusCode.OK, Fixtures.PolicyJson("""["DEVICE_INFO","USB","NETWORK","FILES"]""", version: 3));
        await rt.RefreshPolicyAsync(CancellationToken.None);
        Assert.False(rt.Gate.IsScopeGranted("NETWORK"));
        Assert.Empty(_files.Watchers);
    }

    [Fact]
    public async Task User_disconnect_calls_DELETE_and_wipes()
    {
        await using var rt = await EnrolledAsync();
        _http.On("DELETE", "/api/v1/device", _ => new HttpResponseMessage(HttpStatusCode.NoContent));
        Assert.True(await rt.DisconnectAsync(CancellationToken.None));
        Assert.Single(_http.To("DELETE", "/device"));
        Assert.Equal(AgentStatus.Disconnected, rt.Status);
        Assert.Null(_secrets.Get(SecretKeys.DeviceToken));
        rt.ResetToNotEnrolled();
        Assert.Equal(AgentStatus.NotEnrolled, rt.Status);
    }

    [Fact]
    public async Task User_disconnect_offline_still_wipes_locally()
    {
        await using var rt = await EnrolledAsync();
        _http.On("DELETE", "/api/v1/device", _ => FakeHttpHandler.Error(HttpStatusCode.BadGateway, "Bad Gateway", "x"));
        Assert.False(await rt.DisconnectAsync(CancellationToken.None));
        Assert.Equal(AgentStatus.Disconnected, rt.Status);
        Assert.Null(_secrets.Get(SecretKeys.DeviceToken));
    }

    [Fact]
    public async Task Policy_without_consent_purges_already_queued_events()
    {
        await using var rt = await EnrolledAsync();
        _usb.Raise(new UsbChange("CONNECTED", "Stick", @"USB\VID_0781&PID_5581\ABC", T0));
        _http.OnJson("GET", "/device/policy", HttpStatusCode.OK, Fixtures.PolicyJson("""["DEVICE_INFO","APP_USAGE"]""", version: 5));
        await rt.RefreshPolicyAsync(CancellationToken.None);
        Assert.DoesNotContain(rt.Queue.PeekBatch(100), q => q.Event.Type == "USB");
        Assert.False(_usb.Started);
    }
}

public class SpkiPinningTests
{
    private static X509Certificate2 SelfSigned(string cn)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var req = new CertificateRequest($"CN={cn}", key, HashAlgorithmName.SHA256);
        return req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(30));
    }

    [Fact]
    public void Pin_matches_only_the_pinned_key()
    {
        using var a = SelfSigned("a");
        using var b = SelfSigned("b");
        var pin = SpkiPinning.ComputePin(a);
        Assert.Equal(44, pin.Length); // base64 of 32 bytes
        Assert.True(SpkiPinning.Validate(a, null, System.Net.Security.SslPolicyErrors.None, new[] { pin }));
        Assert.False(SpkiPinning.Validate(b, null, System.Net.Security.SslPolicyErrors.None, new[] { pin }));
    }

    [Fact]
    public void Pinning_never_overrides_chain_errors()
    {
        using var a = SelfSigned("a");
        Assert.False(SpkiPinning.Validate(a, null, System.Net.Security.SslPolicyErrors.RemoteCertificateChainErrors, new[] { SpkiPinning.ComputePin(a) }));
        Assert.True(SpkiPinning.Validate(a, null, System.Net.Security.SslPolicyErrors.None, Array.Empty<string>()));
    }
}
