using System.Text.Json;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Core.Storage;

/// <summary>Non-secret enrolment state (the device token itself lives in <see cref="ISecretStore"/>).</summary>
public sealed record AgentState
{
    public string? ServerUrl { get; init; }
    public string? DeviceId { get; init; }
    public IReadOnlyList<string> LocalScopes { get; init; } = Array.Empty<string>();
    public string? AcceptedBy { get; init; }
    public string? ConsentPolicyVersion { get; init; }
    public IReadOnlyList<string> SpkiPins { get; init; } = Array.Empty<string>();
    public DateTimeOffset? EnrolledAt { get; init; }
    public bool Disconnected { get; init; }
    public int HeartbeatIntervalSec { get; init; } = 300;
}

/// <summary>Small JSON file store with atomic replace.</summary>
public sealed class JsonFileStore<T> where T : class
{
    private readonly string _path;
    private readonly object _lock = new();

    public JsonFileStore(string path) => _path = path;

    public T? Load()
    {
        lock (_lock)
        {
            try
            {
                if (!File.Exists(_path)) return null;
                return JsonSerializer.Deserialize<T>(File.ReadAllText(_path), CustosJson.Options);
            }
            catch (JsonException) { return null; }
            catch (IOException) { return null; }
        }
    }

    public void Save(T value)
    {
        lock (_lock)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(_path))!);
            var tmp = _path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(value, CustosJson.Options));
            File.Move(tmp, _path, overwrite: true);
        }
    }

    public void Delete()
    {
        lock (_lock)
        {
            try { if (File.Exists(_path)) File.Delete(_path); } catch (IOException) { }
        }
    }
}

public sealed class InMemorySecretStore : ISecretStore
{
    private readonly Dictionary<string, string> _d = new();
    public string? Get(string key) { lock (_d) return _d.TryGetValue(key, out var v) ? v : null; }
    public void Set(string key, string value) { lock (_d) _d[key] = value; }
    public void Delete(string key) { lock (_d) _d.Remove(key); }
}

public static class SecretKeys
{
    public const string DeviceToken = "deviceToken";
}

public static class HardwareId
{
    /// <summary>The contract asks for a stable per-install id hashed client-side; we send SHA-256 hex of (salt + raw id).</summary>
    public static string? Hash(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var bytes = System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("custos-hwid-v1:" + raw.Trim()));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }
}
