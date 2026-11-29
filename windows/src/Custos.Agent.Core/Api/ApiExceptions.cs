using System.Net;
using System.Text.Json;
using Custos.Agent.Core.Contract;

namespace Custos.Agent.Core.Api;

public class ApiException : Exception
{
    public HttpStatusCode StatusCode { get; }
    public ApiError? Error { get; }
    public TimeSpan? RetryAfter { get; }

    public ApiException(HttpStatusCode status, ApiError? error, TimeSpan? retryAfter, string? message = null)
        : base(message ?? $"HTTP {(int)status} {error?.Error}: {error?.Message}")
    {
        StatusCode = status;
        Error = error;
        RetryAfter = retryAfter;
    }

    public bool IsTransient =>
        StatusCode == HttpStatusCode.TooManyRequests || (int)StatusCode >= 500 || StatusCode == HttpStatusCode.RequestTimeout;
}

/// <summary>HTTP 410: the device was revoked/deleted. The agent must stop and wipe (agent rule 6).</summary>
public sealed class DeviceRevokedException : ApiException
{
    public DeviceRevokedException(ApiError? error) : base(HttpStatusCode.Gone, error, null, "Device revoked (HTTP 410)") { }
}

/// <summary>HTTP 403 with error "ConsentRequired". Details list which types lack which scope.</summary>
public sealed class ConsentRequiredException : ApiException
{
    public IReadOnlyList<(string Type, string RequiredScope)> Missing { get; }

    public ConsentRequiredException(ApiError? error) : base(HttpStatusCode.Forbidden, error, null, "ConsentRequired (HTTP 403)")
    {
        var list = new List<(string, string)>();
        if (error?.Details is { ValueKind: JsonValueKind.Array } arr)
        {
            foreach (var d in arr.EnumerateArray())
            {
                if (d.ValueKind != JsonValueKind.Object) continue;
                var type = d.TryGetProperty("type", out var t) ? t.GetString() : null;
                var scope = d.TryGetProperty("requiredScope", out var s) ? s.GetString() : null;
                if (type != null) list.Add((type, scope ?? ""));
            }
        }
        Missing = list;
    }
}

/// <summary>Transport failure (DNS, TLS, connection reset, timeout). Always transient.</summary>
public sealed class ApiTransportException : Exception
{
    public ApiTransportException(string message, Exception inner) : base(message, inner) { }
}
