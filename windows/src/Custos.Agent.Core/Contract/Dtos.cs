using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace Custos.Agent.Core.Contract;

// DTOs for the device API (API_DOCUMENTATION.md section 3). Property names are
// produced by the camelCase policy in CustosJson.Options.

public sealed record ConsentPayload(
    string PolicyVersion,
    string AcceptedBy,
    DateTimeOffset AcceptedAt,
    IReadOnlyList<string> Scopes);

public sealed record EnrollRequest(
    string PairingCode,
    string Platform,
    string DeviceName,
    string Model,
    string OsVersion,
    string AgentVersion,
    string? HardwareId,
    ConsentPayload Consent);

public sealed record EnrollResponse(
    string DeviceId,
    string DeviceToken,
    int HeartbeatIntervalSec,
    DevicePolicy Policy);

public sealed record PolicyTextScope(string Scope, string Title, string Description);

public sealed record PolicyText(
    string PolicyVersion,
    string Language,
    string Title,
    string Body,
    IReadOnlyList<PolicyTextScope> Scopes);

public sealed record BatteryInfo(double Level, bool Charging);

public sealed record PermissionStatus(string Name, string State);

public sealed record HeartbeatRequest(
    string AgentVersion,
    string OsVersion,
    BatteryInfo? Battery,
    string Network,
    IReadOnlyList<PermissionStatus> Permissions);

public sealed record HeartbeatResponse(
    DateTimeOffset ServerTime,
    int PendingCommands,
    int PolicyVersion,
    int HeartbeatIntervalSec);

public sealed class DeviceEvent
{
    public required string ClientEventId { get; init; }
    public required string Type { get; init; }
    public required DateTimeOffset OccurredAt { get; init; }
    public DateTimeOffset? EndedAt { get; init; }
    public required JsonObject Data { get; init; }
}

public sealed record EventsRequest(IReadOnlyList<DeviceEvent> Events);

public sealed record EventsResponse(int Accepted, int Duplicates);

public sealed record GeofenceDto(string Id, string Name, double Latitude, double Longitude, double RadiusM);

public sealed record AppLimit(string PackageName, int DailyMinutes);

public sealed record Downtime(bool Enabled, string Start, string End, string? Timezone);

public sealed record DevicePolicy
{
    public int Version { get; init; }
    public int HeartbeatIntervalSec { get; init; } = 300;
    public int LocationIntervalSec { get; init; } = 900;
    public IReadOnlyList<string> ConsentedScopes { get; init; } = Array.Empty<string>();
    public IReadOnlyList<GeofenceDto> Geofences { get; init; } = Array.Empty<GeofenceDto>();
    public IReadOnlyList<AppLimit> AppLimits { get; init; } = Array.Empty<AppLimit>();
    public IReadOnlyList<string> BlockedApps { get; init; } = Array.Empty<string>();
    public Downtime? Downtime { get; init; }
    public IReadOnlyList<string> WatchedFolders { get; init; } = Array.Empty<string>();
    public bool ScreenshotOnDemand { get; init; }
}

public sealed record DeviceCommand(
    string Id,
    string Type,
    JsonObject? Payload,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ExpiresAt);

public sealed record CommandsResponse(IReadOnlyList<DeviceCommand> Commands);

public sealed record CommandResultRequest(string Status, string? Message, JsonObject? Data);

public sealed record ScreenshotResponse(string Id);

public sealed record ApplicationEntry(string PackageName, string AppName, string? Version, bool IsSystem);

public sealed record ApplicationsRequest(IReadOnlyList<ApplicationEntry> Applications);

public sealed record ApplicationsResponse(int Count, int Added, int Removed);

public sealed record ConsentUpdateRequest(string PolicyVersion, string AcceptedBy, IReadOnlyList<string> Scopes);

public sealed record ApiError(int StatusCode, string? Error, string? Message, JsonElement? Details);

public static class CustosJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new UtcIsoDateTimeOffsetConverter() },
    };
}

/// <summary>Writes timestamps exactly as the contract shows: ISO-8601 UTC with milliseconds and 'Z'.</summary>
public sealed class UtcIsoDateTimeOffsetConverter : JsonConverter<DateTimeOffset>
{
    public const string Format = "yyyy-MM-dd'T'HH:mm:ss.fff'Z'";

    public override DateTimeOffset Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        => DateTimeOffset.Parse(reader.GetString()!, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal);

    public override void Write(Utf8JsonWriter writer, DateTimeOffset value, JsonSerializerOptions options)
        => writer.WriteStringValue(ToWire(value));

    public static string ToWire(DateTimeOffset value)
        => value.UtcDateTime.ToString(Format, System.Globalization.CultureInfo.InvariantCulture);
}
