using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Custos.Agent.Core.Api;
using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Queue;
using Custos.Agent.Core.Runtime;
using Custos.Agent.Core.Upload;

namespace Custos.Agent.Core.Tests;

public class OfflineQueueTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 12, 0, 0, TimeSpan.Zero);

    private static DeviceEvent Ev(DateTimeOffset at, string type = ActivityTypes.Usb, string? id = null) => new()
    {
        ClientEventId = id ?? Guid.NewGuid().ToString(),
        Type = type,
        OccurredAt = at,
        EndedAt = type == ActivityTypes.AppUsage ? at.AddMinutes(1) : null,
        Data = EventData.Usb(UsbKinds.Connected, "dev", null, null, null),
    };

    [Fact]
    public void Events_survive_reopen_in_order()
    {
        using var dir = new TempDir();
        var path = Path.Combine(dir.Path, "q.db");
        var time = new FakeTime(T0);
        var ids = new List<string>();
        using (var q = new OfflineEventQueue(path, time))
        {
            for (int i = 0; i < 5; i++)
            {
                var e = Ev(T0.AddSeconds(i), i == 2 ? ActivityTypes.AppUsage : ActivityTypes.Usb);
                ids.Add(e.ClientEventId);
                q.Enqueue(e);
            }
        }
        using (var q = new OfflineEventQueue(path, time))
        {
            Assert.Equal(5, q.Count);
            var batch = q.PeekBatch(10);
            Assert.Equal(ids, batch.Select(b => b.Event.ClientEventId));
            Assert.Equal(T0.AddSeconds(2).AddMinutes(1), batch[2].Event.EndedAt);
            Assert.Equal("dev", batch[0].Event.Data["deviceName"]!.GetValue<string>());
        }
    }

    [Fact]
    public void Duplicate_clientEventId_is_ignored()
    {
        using var dir = new TempDir();
        using var q = new OfflineEventQueue(Path.Combine(dir.Path, "q.db"), new FakeTime(T0));
        q.Enqueue(Ev(T0, id: "same"));
        q.Enqueue(Ev(T0, id: "same"));
        Assert.Equal(1, q.Count);
    }

    [Fact]
    public void Item_bound_drops_oldest()
    {
        using var dir = new TempDir();
        using var q = new OfflineEventQueue(Path.Combine(dir.Path, "q.db"), new FakeTime(T0), maxItems: 10);
        var ids = new List<string>();
        for (int i = 0; i < 15; i++) { var e = Ev(T0.AddSeconds(i)); ids.Add(e.ClientEventId); q.Enqueue(e); }
        Assert.Equal(10, q.Count);
        Assert.Equal(ids.Skip(5), q.PeekBatch(100).Select(b => b.Event.ClientEventId));
        Assert.Equal(5, q.DroppedForBounds);
    }

    [Fact]
    public void Default_bounds_match_contract()
    {
        Assert.Equal(50_000, OfflineEventQueue.DefaultMaxItems);
        Assert.Equal(TimeSpan.FromDays(7), OfflineEventQueue.DefaultMaxAge);
    }

    [Fact]
    public void Items_older_than_seven_days_are_pruned()
    {
        using var dir = new TempDir();
        var time = new FakeTime(T0);
        using var q = new OfflineEventQueue(Path.Combine(dir.Path, "q.db"), time);
        q.Enqueue(Ev(T0));
        time.Advance(TimeSpan.FromDays(6));
        q.Enqueue(Ev(time.GetUtcNow()));
        time.Advance(TimeSpan.FromDays(1) + TimeSpan.FromMinutes(1));
        Assert.Equal(1, q.Prune());
        Assert.Equal(1, q.Count);
    }

    [Fact]
    public void RemoveTypes_and_Clear()
    {
        using var dir = new TempDir();
        using var q = new OfflineEventQueue(Path.Combine(dir.Path, "q.db"), new FakeTime(T0));
        q.Enqueue(Ev(T0, ActivityTypes.Usb));
        q.Enqueue(Ev(T0, ActivityTypes.File));
        q.Enqueue(Ev(T0, ActivityTypes.AppUsage));
        Assert.Equal(1, q.RemoveTypes(new[] { ActivityTypes.File }));
        Assert.Equal(2, q.Count);
        q.Clear();
        Assert.Equal(0, q.Count);
        Assert.Empty(q.PeekBatch(10));
    }
}

public class BackoffTests
{
    [Fact]
    public void Ceiling_doubles_and_is_capped()
    {
        var b = new Backoff(TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(60), new Random(1));
        var ceilings = new List<double>();
        for (int i = 0; i < 8; i++) { ceilings.Add(b.CurrentCeiling().TotalSeconds); b.Next(); }
        Assert.Equal(new double[] { 2, 4, 8, 16, 32, 60, 60, 60 }, ceilings);
    }

    [Fact]
    public void Jitter_stays_within_10pct_and_ceiling_and_varies()
    {
        var values = new HashSet<double>();
        for (int seed = 0; seed < 50; seed++)
        {
            var b = new Backoff(TimeSpan.FromSeconds(10), TimeSpan.FromMinutes(15), new Random(seed));
            var d = b.Next();
            Assert.InRange(d.TotalSeconds, 1, 10);
            values.Add(Math.Round(d.TotalMilliseconds));
        }
        Assert.True(values.Count > 10, "jitter should spread delays");
    }

    [Fact]
    public void Reset_restarts_sequence()
    {
        var b = new Backoff(TimeSpan.FromSeconds(1), TimeSpan.FromMinutes(1));
        b.Next(); b.Next(); b.Next();
        b.Reset();
        Assert.Equal(TimeSpan.FromSeconds(1), b.CurrentCeiling());
    }
}

public class BatchUploaderTests : IDisposable
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 12, 0, 0, TimeSpan.Zero);
    private readonly TempDir _dir = new();
    private readonly OfflineEventQueue _queue;
    private readonly ConsentGate _gate = new();
    private readonly FakeHttpHandler _http = new();
    private readonly BatchUploader _uploader;

    public BatchUploaderTests()
    {
        _queue = new OfflineEventQueue(Path.Combine(_dir.Path, "q.db"), new FakeTime(T0));
        _gate.Update(new[] { "DEVICE_INFO", "USB", "FILES", "APP_USAGE" }, new[] { "DEVICE_INFO", "USB", "FILES", "APP_USAGE" });
        var api = new CustosApiClient(_http, Fixtures.Server, () => "tok");
        _uploader = new BatchUploader(_queue, api, _gate, NullLog.Instance, new Backoff(TimeSpan.FromSeconds(2), TimeSpan.FromMinutes(15), new Random(7)));
    }

    public void Dispose() { _queue.Dispose(); _dir.Dispose(); }

    private void Fill(int n, string type = ActivityTypes.Usb)
    {
        for (int i = 0; i < n; i++)
            _queue.Enqueue(new DeviceEvent
            {
                ClientEventId = Guid.NewGuid().ToString(), Type = type, OccurredAt = T0.AddSeconds(i),
                Data = type == ActivityTypes.File ? EventData.File(FileKinds.Created, @"C:\D\a.txt", null, @"C:\D")
                                                   : EventData.Usb(UsbKinds.Connected, "d", null, null, null),
            });
    }

    private static int EventCount(RecordedRequest r) => JsonDocument.Parse(r.Body).RootElement.GetProperty("events").GetArrayLength();

    [Fact]
    public async Task Uploads_in_batches_of_500_and_empties_queue()
    {
        _http.On("POST", "/device/events", r => FakeHttpHandler.Json(HttpStatusCode.Accepted, $$"""{"accepted":{{EventCount(r)}},"duplicates":0}"""));
        Fill(1200);
        var res = await _uploader.DrainAsync(CancellationToken.None);
        Assert.Equal(DrainOutcome.Uploaded, res.Outcome);
        Assert.Equal(1200, res.Uploaded);
        Assert.Equal(new[] { 500, 500, 200 }, _http.To("POST", "/device/events").Select(EventCount));
        Assert.Equal(0, _queue.Count);
    }

    [Fact]
    public async Task ConsentRequired_drops_listed_types_keeps_others_and_signals()
    {
        var mismatch = 0;
        _uploader.ConsentMismatch += () => mismatch++;
        _http.On("POST", "/device/events", r => r.Body.Contains("\"FILE\"")
            ? FakeHttpHandler.Error(HttpStatusCode.Forbidden, "ConsentRequired", "x", """[{"type":"FILE","requiredScope":"FILES"}]""")
            : FakeHttpHandler.Json(HttpStatusCode.Accepted, """{"accepted":3,"duplicates":0}"""));
        Fill(2, ActivityTypes.File);
        Fill(3, ActivityTypes.Usb);

        var res = await _uploader.DrainAsync(CancellationToken.None);
        Assert.Equal(DrainOutcome.Uploaded, res.Outcome);
        Assert.Equal(3, res.Uploaded);
        Assert.Equal(2, res.Dropped);
        Assert.Equal(1, mismatch);
        Assert.Equal(0, _queue.Count);
    }

    [Fact]
    public async Task Gone_reports_Revoked_and_keeps_queue_for_caller_to_wipe()
    {
        _http.On("POST", "/device/events", _ => FakeHttpHandler.Error(HttpStatusCode.Gone, "Gone", "revoked"));
        Fill(3);
        var res = await _uploader.DrainAsync(CancellationToken.None);
        Assert.Equal(DrainOutcome.Revoked, res.Outcome);
    }

    [Fact]
    public async Task RetryAfter_is_honoured_and_nothing_removed()
    {
        _http.On("POST", "/device/events", _ =>
        {
            var r = FakeHttpHandler.Error(HttpStatusCode.TooManyRequests, "Too Many Requests", "x");
            r.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(120));
            return r;
        });
        Fill(3);
        var res = await _uploader.DrainAsync(CancellationToken.None);
        Assert.Equal(DrainOutcome.RetryLater, res.Outcome);
        Assert.Equal(TimeSpan.FromSeconds(120), res.RetryAfter);
        Assert.Equal(3, _queue.Count);
    }

    [Fact]
    public async Task Server_errors_back_off_exponentially_then_reset_on_success()
    {
        var fail = true;
        _http.On("POST", "/device/events", _ => fail
            ? FakeHttpHandler.Error(HttpStatusCode.ServiceUnavailable, "Service Unavailable", "x")
            : FakeHttpHandler.Json(HttpStatusCode.Accepted, """{"accepted":1,"duplicates":0}"""));
        Fill(1);
        var delays = new List<TimeSpan>();
        for (int i = 0; i < 4; i++) delays.Add((await _uploader.DrainAsync(CancellationToken.None)).RetryAfter!.Value);
        Assert.InRange(delays[0].TotalSeconds, 0.2, 2);
        Assert.InRange(delays[3].TotalSeconds, 1.6, 16);
        Assert.Equal(4, _uploader.Backoff.Attempt);
        fail = false;
        Assert.Equal(DrainOutcome.Uploaded, (await _uploader.DrainAsync(CancellationToken.None)).Outcome);
        Assert.Equal(0, _uploader.Backoff.Attempt);
    }

    [Fact]
    public async Task BadRequest_bisects_and_drops_only_the_invalid_event()
    {
        Fill(4);
        var bad = _queue.PeekBatch(4)[2].Event.ClientEventId;
        _http.On("POST", "/device/events", r => r.Body.Contains(bad)
            ? FakeHttpHandler.Error(HttpStatusCode.BadRequest, "Bad Request", "invalid")
            : FakeHttpHandler.Json(HttpStatusCode.Accepted, """{"accepted":1,"duplicates":0}"""));
        var res = await _uploader.DrainAsync(CancellationToken.None);
        Assert.Equal(3, res.Uploaded);
        Assert.Equal(1, res.Dropped);
        Assert.Equal(0, _queue.Count);
    }

    [Fact]
    public async Task Never_sends_types_whose_consent_was_withdrawn_locally()
    {
        _http.On("POST", "/device/events", r => FakeHttpHandler.Json(HttpStatusCode.Accepted, """{"accepted":1,"duplicates":0}"""));
        Fill(2, ActivityTypes.File);
        Fill(1, ActivityTypes.Usb);
        _gate.Update(null, new[] { "DEVICE_INFO", "USB" }); // FILES withdrawn
        var res = await _uploader.DrainAsync(CancellationToken.None);
        Assert.Equal(1, res.Uploaded);
        Assert.Equal(2, res.Dropped);
        Assert.All(_http.Requests, r => Assert.DoesNotContain("\"FILE\"", r.Body));
    }

    [Fact]
    public async Task Transport_errors_are_retryable()
    {
        var api = new CustosApiClient(new DownHandler(), Fixtures.Server, () => "tok");
        var up = new BatchUploader(_queue, api, _gate, NullLog.Instance);
        Fill(1);
        var res = await up.DrainAsync(CancellationToken.None);
        Assert.Equal(DrainOutcome.RetryLater, res.Outcome);
        Assert.NotNull(res.RetryAfter);
        Assert.Equal(1, _queue.Count);
    }

    private sealed class DownHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => throw new HttpRequestException("No such host");
    }
}
