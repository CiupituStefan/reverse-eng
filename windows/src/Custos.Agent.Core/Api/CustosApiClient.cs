using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Custos.Agent.Core.Contract;

namespace Custos.Agent.Core.Api;

/// <summary>
/// Typed client for the device API (API doc section 3). Every non-2xx response is mapped to
/// <see cref="ApiException"/> (or the 410 / 403-ConsentRequired subclasses).
/// </summary>
public sealed class CustosApiClient
{
    private readonly HttpClient _http;
    private readonly Func<string?> _token;

    public Uri BaseUri { get; }

    /// <param name="serverUrl">e.g. https://custos.example.org or https://custos.example.org/api/v1</param>
    public CustosApiClient(HttpMessageHandler handler, string serverUrl, Func<string?> tokenProvider, TimeSpan? timeout = null)
    {
        BaseUri = NormalizeBaseUri(serverUrl);
        _http = new HttpClient(handler, disposeHandler: false) { BaseAddress = BaseUri, Timeout = timeout ?? TimeSpan.FromSeconds(60) };
        _http.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("CustosAgent-Windows", AgentInfo.Version));
        _token = tokenProvider;
    }

    /// <summary>Normalises the admin-provided server URL to ".../api/v1/". TLS is mandatory (agent rule 7).</summary>
    public static Uri NormalizeBaseUri(string serverUrl)
    {
        if (string.IsNullOrWhiteSpace(serverUrl)) throw new ArgumentException("Server URL is required.");
        var s = serverUrl.Trim();
        if (!s.Contains("://", StringComparison.Ordinal)) s = "https://" + s;
        if (!Uri.TryCreate(s, UriKind.Absolute, out var uri)) throw new ArgumentException("Invalid server URL.");
        if (uri.Scheme != Uri.UriSchemeHttps) throw new ArgumentException("Only https:// server URLs are allowed (TLS required).");
        var path = uri.AbsolutePath.TrimEnd('/');
        if (!path.EndsWith("/api/v1", StringComparison.OrdinalIgnoreCase)) path += "/api/v1";
        var b = new UriBuilder(uri) { Path = path + "/", Query = "", Fragment = "" };
        return b.Uri;
    }

    public Task<PolicyText> GetPolicyTextAsync(string lang, CancellationToken ct)
        => SendAsync<PolicyText>(HttpMethod.Get, $"device/policy-text?lang={Uri.EscapeDataString(lang)}", null, auth: false, ct);

    public Task<EnrollResponse> EnrollAsync(EnrollRequest req, CancellationToken ct)
        => SendAsync<EnrollResponse>(HttpMethod.Post, "device/enroll", JsonContent.Create(req, options: CustosJson.Options), auth: false, ct);

    public Task<HeartbeatResponse> HeartbeatAsync(HeartbeatRequest req, CancellationToken ct)
        => SendAsync<HeartbeatResponse>(HttpMethod.Post, "device/heartbeat", JsonContent.Create(req, options: CustosJson.Options), true, ct);

    public Task<EventsResponse> UploadEventsAsync(IReadOnlyList<DeviceEvent> events, CancellationToken ct)
    {
        if (events.Count is < 1 or > 500) throw new ArgumentOutOfRangeException(nameof(events), "1..500 events per request");
        return SendAsync<EventsResponse>(HttpMethod.Post, "device/events", JsonContent.Create(new EventsRequest(events), options: CustosJson.Options), true, ct);
    }

    public Task<DevicePolicy> GetPolicyAsync(CancellationToken ct)
        => SendAsync<DevicePolicy>(HttpMethod.Get, "device/policy", null, true, ct);

    public Task<CommandsResponse> GetCommandsAsync(CancellationToken ct)
        => SendAsync<CommandsResponse>(HttpMethod.Get, "device/commands", null, true, ct);

    public Task PostCommandResultAsync(string commandId, CommandResultRequest result, CancellationToken ct)
        => SendAsync<JsonElement?>(HttpMethod.Post, $"device/commands/{Uri.EscapeDataString(commandId)}/result",
            JsonContent.Create(result, options: CustosJson.Options), true, ct);

    public Task<ScreenshotResponse> UploadScreenshotAsync(byte[] image, string mediaType, DateTimeOffset capturedAt, string? commandId, CancellationToken ct)
    {
        if (image.Length > 8 * 1024 * 1024) throw new ArgumentException("Screenshot exceeds 8 MB.");
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(image);
        file.Headers.ContentType = new MediaTypeHeaderValue(mediaType);
        form.Add(file, "file", mediaType == "image/png" ? "screenshot.png" : "screenshot.jpg");
        form.Add(new StringContent(UtcIsoDateTimeOffsetConverter.ToWire(capturedAt)), "capturedAt");
        if (!string.IsNullOrEmpty(commandId)) form.Add(new StringContent(commandId), "commandId");
        return SendAsync<ScreenshotResponse>(HttpMethod.Post, "device/screenshots", form, true, ct);
    }

    public Task<ApplicationsResponse> PutApplicationsAsync(IReadOnlyList<ApplicationEntry> apps, CancellationToken ct)
        => SendAsync<ApplicationsResponse>(HttpMethod.Put, "device/applications",
            JsonContent.Create(new ApplicationsRequest(apps.Take(2000).ToList()), options: CustosJson.Options), true, ct);

    public Task PutConsentAsync(ConsentUpdateRequest req, CancellationToken ct)
        => SendAsync<JsonElement?>(HttpMethod.Put, "device/consent", JsonContent.Create(req, options: CustosJson.Options), true, ct);

    public Task DeleteDeviceAsync(CancellationToken ct)
        => SendAsync<JsonElement?>(HttpMethod.Delete, "device", null, true, ct);

    private async Task<T> SendAsync<T>(HttpMethod method, string relative, HttpContent? content, bool auth, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(method, relative) { Content = content };
        if (auth)
        {
            var token = _token() ?? throw new InvalidOperationException("Device is not enrolled (no device token).");
            req.Headers.Authorization = new AuthenticationHeaderValue("Device", token);
        }

        HttpResponseMessage resp;
        try
        {
            resp = await _http.SendAsync(req, ct).ConfigureAwait(false);
        }
        catch (HttpRequestException ex) { throw new ApiTransportException(ex.Message, ex); }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested) { throw new ApiTransportException("Request timed out", ex); }

        using (resp)
        {
            if (resp.IsSuccessStatusCode)
            {
                if (resp.StatusCode == HttpStatusCode.NoContent || resp.Content.Headers.ContentLength == 0)
                    return default!;
                var body = await resp.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
                if (string.IsNullOrWhiteSpace(body)) return default!;
                return JsonSerializer.Deserialize<T>(body, CustosJson.Options)!;
            }

            ApiError? error = null;
            try
            {
                var body = await resp.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
                if (!string.IsNullOrWhiteSpace(body)) error = JsonSerializer.Deserialize<ApiError>(body, CustosJson.Options);
            }
            catch (JsonException) { /* non-JSON error body (proxy page etc.) */ }

            var retryAfter = ParseRetryAfter(resp.Headers.RetryAfter, DateTimeOffset.UtcNow);
            if (resp.StatusCode == HttpStatusCode.Gone) throw new DeviceRevokedException(error);
            if (resp.StatusCode == HttpStatusCode.Forbidden && string.Equals(error?.Error, "ConsentRequired", StringComparison.Ordinal))
                throw new ConsentRequiredException(error);
            throw new ApiException(resp.StatusCode, error, retryAfter);
        }
    }

    /// <summary>Retry-After may be delta-seconds or an HTTP date.</summary>
    public static TimeSpan? ParseRetryAfter(RetryConditionHeaderValue? h, DateTimeOffset now)
    {
        if (h == null) return null;
        if (h.Delta is { } d) return d < TimeSpan.Zero ? TimeSpan.Zero : d;
        if (h.Date is { } date)
        {
            var delta = date - now;
            return delta < TimeSpan.Zero ? TimeSpan.Zero : delta;
        }
        return null;
    }
}

public static class AgentInfo
{
    public static string Version { get; } =
        typeof(AgentInfo).Assembly.GetName().Version is { } v ? $"{v.Major}.{v.Minor}.{v.Build}" : "1.0.0";
}
