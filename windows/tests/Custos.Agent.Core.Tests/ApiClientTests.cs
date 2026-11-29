using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Custos.Agent.Core.Api;
using Custos.Agent.Core.Contract;

namespace Custos.Agent.Core.Tests;

public class ApiClientTests
{
    [Theory]
    [InlineData("https://custos.test", "https://custos.test/api/v1/")]
    [InlineData("custos.test", "https://custos.test/api/v1/")]
    [InlineData("https://custos.test/api/v1", "https://custos.test/api/v1/")]
    [InlineData("https://custos.test/sub/", "https://custos.test/sub/api/v1/")]
    [InlineData("https://custos.test:8443/api/v1/", "https://custos.test:8443/api/v1/")]
    public void NormalizeBaseUri_adds_api_prefix(string input, string expected)
        => Assert.Equal(expected, CustosApiClient.NormalizeBaseUri(input).ToString());

    [Fact]
    public void NormalizeBaseUri_rejects_plain_http()
        => Assert.Throws<ArgumentException>(() => CustosApiClient.NormalizeBaseUri("http://custos.test"));

    [Fact]
    public async Task Enroll_sends_contract_shape_without_auth()
    {
        var h = new FakeHttpHandler().OnJson("POST", "/api/v1/device/enroll", HttpStatusCode.Created, Fixtures.EnrollJson(Fixtures.PolicyJson()));
        var api = new CustosApiClient(h, Fixtures.Server, () => null);
        var resp = await api.EnrollAsync(new EnrollRequest("K7Q29MZX", Platforms.Windows, "PC-ANA", "Laptop", "Windows 11", "1.0.0", "abc",
            new ConsentPayload("2026-11-01", "Ana Popescu", new DateTimeOffset(2026, 11, 29, 14, 0, 0, TimeSpan.Zero), new[] { "DEVICE_INFO", "USB" })),
            CancellationToken.None);

        Assert.Equal("tok_abc123", resp.DeviceToken);
        Assert.Equal(1, resp.Policy.Version);
        Assert.Contains("C:\\Users\\Ana\\Documents", resp.Policy.WatchedFolders);
        var req = Assert.Single(h.Requests);
        Assert.Null(req.Authorization);
        using var doc = JsonDocument.Parse(req.Body);
        var root = doc.RootElement;
        Assert.Equal("K7Q29MZX", root.GetProperty("pairingCode").GetString());
        Assert.Equal("WINDOWS", root.GetProperty("platform").GetString());
        Assert.Equal("2026-11-29T14:00:00.000Z", root.GetProperty("consent").GetProperty("acceptedAt").GetString());
        Assert.Equal(2, root.GetProperty("consent").GetProperty("scopes").GetArrayLength());
    }

    [Fact]
    public async Task Authenticated_calls_use_Device_scheme()
    {
        var h = new FakeHttpHandler().OnJson("GET", "/device/policy", HttpStatusCode.OK, Fixtures.PolicyJson());
        var api = new CustosApiClient(h, Fixtures.Server, () => "tok_xyz");
        await api.GetPolicyAsync(CancellationToken.None);
        Assert.Equal("Device tok_xyz", h.Requests[0].Authorization);
    }

    [Fact]
    public async Task Gone_maps_to_DeviceRevokedException()
    {
        var h = new FakeHttpHandler().On("POST", "/device/heartbeat", _ => FakeHttpHandler.Error(HttpStatusCode.Gone, "Gone", "revoked"));
        var api = new CustosApiClient(h, Fixtures.Server, () => "t");
        await Assert.ThrowsAsync<DeviceRevokedException>(() =>
            api.HeartbeatAsync(new HeartbeatRequest("1.0.0", "w", null, "WIFI", Array.Empty<PermissionStatus>()), CancellationToken.None));
    }

    [Fact]
    public async Task ConsentRequired_parses_details()
    {
        var h = new FakeHttpHandler().On("POST", "/device/events", _ => FakeHttpHandler.Error(HttpStatusCode.Forbidden, "ConsentRequired", "no consent",
            """[{"type":"USB","requiredScope":"USB"},{"type":"FILE","requiredScope":"FILES"}]"""));
        var api = new CustosApiClient(h, Fixtures.Server, () => "t");
        var ex = await Assert.ThrowsAsync<ConsentRequiredException>(() => api.UploadEventsAsync(new[] { Ev() }, CancellationToken.None));
        Assert.Equal(new[] { ("USB", "USB"), ("FILE", "FILES") }, ex.Missing);
    }

    [Fact]
    public async Task Plain_403_is_not_ConsentRequired()
    {
        var h = new FakeHttpHandler().On("POST", "/device/events", _ => FakeHttpHandler.Error(HttpStatusCode.Forbidden, "Forbidden", "nope"));
        var api = new CustosApiClient(h, Fixtures.Server, () => "t");
        var ex = await Assert.ThrowsAsync<ApiException>(() => api.UploadEventsAsync(new[] { Ev() }, CancellationToken.None));
        Assert.IsNotType<ConsentRequiredException>(ex);
    }

    [Fact]
    public async Task RateLimited_exposes_RetryAfter_seconds()
    {
        var h = new FakeHttpHandler().On("POST", "/device/events", _ =>
        {
            var r = FakeHttpHandler.Error(HttpStatusCode.TooManyRequests, "Too Many Requests", "slow down");
            r.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(42));
            return r;
        });
        var api = new CustosApiClient(h, Fixtures.Server, () => "t");
        var ex = await Assert.ThrowsAsync<ApiException>(() => api.UploadEventsAsync(new[] { Ev() }, CancellationToken.None));
        Assert.Equal(TimeSpan.FromSeconds(42), ex.RetryAfter);
        Assert.True(ex.IsTransient);
    }

    [Fact]
    public void RetryAfter_http_date_is_relative_to_now()
    {
        var now = new DateTimeOffset(2026, 11, 29, 12, 0, 0, TimeSpan.Zero);
        Assert.Equal(TimeSpan.FromSeconds(90), CustosApiClient.ParseRetryAfter(new RetryConditionHeaderValue(now.AddSeconds(90)), now));
        Assert.Equal(TimeSpan.Zero, CustosApiClient.ParseRetryAfter(new RetryConditionHeaderValue(now.AddSeconds(-5)), now));
    }

    [Fact]
    public async Task Events_serialisation_omits_null_optional_fields()
    {
        var h = new FakeHttpHandler().OnJson("POST", "/device/events", HttpStatusCode.Accepted, """{"accepted":1,"duplicates":0}""");
        var api = new CustosApiClient(h, Fixtures.Server, () => "t");
        var resp = await api.UploadEventsAsync(new[] { Ev() }, CancellationToken.None);
        Assert.Equal(1, resp.Accepted);
        using var doc = JsonDocument.Parse(h.Requests[0].Body);
        var e = doc.RootElement.GetProperty("events")[0];
        Assert.False(e.TryGetProperty("endedAt", out _));
        var data = e.GetProperty("data");
        Assert.Equal("CONNECTED", data.GetProperty("kind").GetString());
        Assert.False(data.TryGetProperty("serial", out _));
        Assert.Equal("2026-11-29T13:00:00.000Z", e.GetProperty("occurredAt").GetString());
    }

    [Fact]
    public async Task Upload_rejects_more_than_500()
    {
        var api = new CustosApiClient(new FakeHttpHandler(), Fixtures.Server, () => "t");
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            api.UploadEventsAsync(Enumerable.Range(0, 501).Select(_ => Ev()).ToList(), CancellationToken.None));
    }

    [Fact]
    public async Task Screenshot_is_multipart_with_capturedAt_and_commandId()
    {
        var h = new FakeHttpHandler().OnJson("POST", "/device/screenshots", HttpStatusCode.Created, """{"id":"s1"}""");
        var api = new CustosApiClient(h, Fixtures.Server, () => "t");
        var r = await api.UploadScreenshotAsync(new byte[] { 1, 2, 3 }, "image/jpeg", new DateTimeOffset(2026, 11, 29, 13, 5, 0, TimeSpan.Zero), "cmd-1", CancellationToken.None);
        Assert.Equal("s1", r.Id);
        var req = h.Requests[0];
        Assert.Equal("multipart/form-data", req.ContentType);
        Assert.Contains("name=capturedAt", req.Body);
        Assert.Contains("2026-11-29T13:05:00.000Z", req.Body);
        Assert.Contains("name=commandId", req.Body);
        Assert.Contains("name=file", req.Body);
    }

    [Fact]
    public async Task Transport_failure_maps_to_ApiTransportException()
    {
        var api = new CustosApiClient(new ThrowingHandler(), Fixtures.Server, () => "t");
        await Assert.ThrowsAsync<ApiTransportException>(() => api.GetPolicyAsync(CancellationToken.None));
    }

    private sealed class ThrowingHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => throw new HttpRequestException("connection refused");
    }

    internal static DeviceEvent Ev(string type = ActivityTypes.Usb) => new()
    {
        ClientEventId = Guid.NewGuid().ToString(),
        Type = type,
        OccurredAt = new DateTimeOffset(2026, 11, 29, 13, 0, 0, TimeSpan.Zero),
        Data = EventData.Usb(UsbKinds.Connected, "SanDisk Ultra", "0781", "5581", null),
    };
}
