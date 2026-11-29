using System.Net;
using System.Text;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Core.Tests;

public sealed record RecordedRequest(HttpMethod Method, string PathAndQuery, string? Authorization, string? ContentType, string Body);

/// <summary>In-process fake server: route by "METHOD /path" to a responder. Records every request.</summary>
public sealed class FakeHttpHandler : HttpMessageHandler
{
    private readonly List<(string Method, string Path, Func<RecordedRequest, HttpResponseMessage> Respond)> _routes = new();
    public List<RecordedRequest> Requests { get; } = new();

    public FakeHttpHandler On(string method, string path, Func<RecordedRequest, HttpResponseMessage> respond)
    {
        _routes.Insert(0, (method, path, respond)); // later registrations win
        return this;
    }

    public FakeHttpHandler OnJson(string method, string path, HttpStatusCode status, string json)
        => On(method, path, _ => Json(status, json));

    public static HttpResponseMessage Json(HttpStatusCode status, string json)
        => new(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    public static HttpResponseMessage Error(HttpStatusCode status, string error, string message, string detailsJson = "[]")
        => Json(status, $$"""{"statusCode":{{(int)status}},"error":"{{error}}","message":"{{message}}","details":{{detailsJson}}}""");

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content == null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
        var rec = new RecordedRequest(request.Method, request.RequestUri!.PathAndQuery,
            request.Headers.Authorization?.ToString(), request.Content?.Headers.ContentType?.MediaType, body);
        lock (Requests) Requests.Add(rec);
        var path = request.RequestUri!.AbsolutePath;
        foreach (var r in _routes)
        {
            if (r.Method == request.Method.Method && path.EndsWith(r.Path, StringComparison.Ordinal))
                return r.Respond(rec);
        }
        return Error(HttpStatusCode.NotFound, "Not Found", $"no fake route for {request.Method} {path}");
    }

    public IEnumerable<RecordedRequest> To(string method, string path)
    {
        lock (Requests) return Requests.Where(r => r.Method.Method == method && r.PathAndQuery.Split('?')[0].EndsWith(path)).ToList();
    }
}

public sealed class FakeTime : TimeProvider
{
    private DateTimeOffset _now;
    public FakeTime(DateTimeOffset start) => _now = start;
    public override DateTimeOffset GetUtcNow() => _now;
    public void Advance(TimeSpan by) => _now += by;
    public void Set(DateTimeOffset t) => _now = t;
}

public sealed class FakeNotifier : INotifier
{
    public int CaptureNotices { get; private set; }
    public List<(string Title, string Body)> Messages { get; } = new();
    public List<string> Order { get; }

    public FakeNotifier(List<string>? order = null) => Order = order ?? new List<string>();

    public Task ShowCaptureNoticeAsync(CancellationToken ct)
    {
        CaptureNotices++;
        Order.Add("notice");
        return Task.CompletedTask;
    }

    public void ShowMessage(string title, string body) => Messages.Add((title, body));
}

public sealed class FakeCapture : IScreenCapture
{
    private readonly List<string> _order;
    public int Captures { get; private set; }
    public FakeCapture(List<string> order) => _order = order;

    public Task<CapturedImage> CaptureAsync(CancellationToken ct)
    {
        Captures++;
        _order.Add("capture");
        return Task.FromResult(new CapturedImage(new byte[] { 0xFF, 0xD8, 0xFF, 0xD9 }, "image/jpeg"));
    }
}

public sealed class FakeDeviceInfo : IDeviceInfoProvider
{
    public string DeviceName => "PC-ANA";
    public string Model => "Contoso Laptop 13";
    public string OsVersion => "Windows 11 Pro 23H2 (build 22631)";
    public string? RawHardwareId => "machine-guid-123";
    public BatteryInfo? Battery { get; set; } = new(0.8, false);
    public BatteryInfo? GetBattery() => Battery;
    public string GetNetworkKind() => NetworkKinds.Wifi;
}

public sealed class FakeForeground : IForegroundWindowProvider
{
    public ForegroundApp? Current { get; set; }
    public ForegroundApp? GetForegroundApp() => Current;
}

public sealed class FakeUsbSource : IUsbEventSource
{
    public event Action<UsbChange>? Changed;
    public bool Started { get; private set; }
    public void Start() => Started = true;
    public void Stop() => Started = false;
    public void Raise(UsbChange c) => Changed?.Invoke(c);
    public void Dispose() { }
}

public sealed class FakeFileWatcher : IFileWatcher
{
    public string Root { get; }
    public FakeFileWatcher(string root) => Root = root;
    public event Action<RawFileEvent>? Event;
    public event Action<string>? Error;
    public bool Disposed { get; private set; }
    public void Raise(RawFileEvent e) => Event?.Invoke(e);
    public void RaiseError(string m) => Error?.Invoke(m);
    public void Dispose() => Disposed = true;
}

public sealed class FakeFileWatcherFactory : IFileWatcherFactory
{
    public List<FakeFileWatcher> Watchers { get; } = new();
    public IFileWatcher Watch(string root)
    {
        var w = new FakeFileWatcher(root);
        Watchers.Add(w);
        return w;
    }
}

public sealed class TempDir : IDisposable
{
    public string Path { get; } = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "custos-tests-" + Guid.NewGuid().ToString("N"));
    public TempDir() => Directory.CreateDirectory(Path);
    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(Path, true); } catch { }
    }
}

public static class Fixtures
{
    public const string Server = "https://custos.test";

    public static string PolicyJson(string scopesJson = """["DEVICE_INFO","APP_USAGE","USB","SCREENSHOTS","FILES"]""",
        int version = 1, bool screenshotOnDemand = true, string watched = """["C:\\Users\\Ana\\Documents"]""")
        => $$"""
        {"version":{{version}},"heartbeatIntervalSec":300,"locationIntervalSec":900,"consentedScopes":{{scopesJson}},
         "geofences":[],"appLimits":[],"blockedApps":[],"downtime":null,"watchedFolders":{{watched}},"screenshotOnDemand":{{(screenshotOnDemand ? "true" : "false")}}}
        """;

    public static string EnrollJson(string policyJson)
        => $$"""{"deviceId":"7c9e6679-7425-40de-944b-e07fc1f90ae7","deviceToken":"tok_abc123","heartbeatIntervalSec":300,"policy":{{policyJson}}}""";
}
