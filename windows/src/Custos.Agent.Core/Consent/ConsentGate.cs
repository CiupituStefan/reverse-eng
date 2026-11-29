using Custos.Agent.Core.Contract;

namespace Custos.Agent.Core.Consent;

/// <summary>ActivityType -> required ConsentScope (API doc section 2 table).</summary>
public static class ConsentMap
{
    private static readonly Dictionary<string, string> Map = new(StringComparer.Ordinal)
    {
        [ActivityTypes.AppUsage] = ConsentScopes.AppUsage,
        [ActivityTypes.AppInstalled] = ConsentScopes.AppInventory,
        [ActivityTypes.AppRemoved] = ConsentScopes.AppInventory,
        [ActivityTypes.Session] = ConsentScopes.Sessions,
        [ActivityTypes.Usb] = ConsentScopes.Usb,
        [ActivityTypes.Print] = ConsentScopes.Print,
        [ActivityTypes.File] = ConsentScopes.Files,
        [ActivityTypes.Network] = ConsentScopes.Network,
        [ActivityTypes.WebVisit] = ConsentScopes.WebHistory,
        [ActivityTypes.Battery] = ConsentScopes.DeviceInfo,
        [ActivityTypes.Agent] = ConsentScopes.DeviceInfo,
        [ActivityTypes.Geofence] = ConsentScopes.Location,
        [ActivityTypes.PolicyViolation] = ConsentScopes.ParentalControls,
    };

    /// <summary>Returns the required scope or null for an unknown type (unknown types are never allowed).</summary>
    public static string? RequiredScope(string activityType)
        => Map.TryGetValue(activityType, out var s) ? s : null;

    public static IEnumerable<string> TypesForScope(string scope)
        => Map.Where(kv => kv.Value == scope).Select(kv => kv.Key);
}

/// <summary>
/// The single source of truth for "may this agent collect X right now".
/// Effective scopes = scopes the server says are consented (policy.consentedScopes)
/// INTERSECTED with the scopes the local user last chose on this device. A local
/// withdrawal takes effect immediately, even before the server has been told.
/// </summary>
public sealed class ConsentGate
{
    private readonly object _lock = new();
    private HashSet<string> _server = new(StringComparer.Ordinal);
    private HashSet<string> _local = new(StringComparer.Ordinal);
    private HashSet<string> _effective = new(StringComparer.Ordinal);

    public event Action<IReadOnlySet<string>>? Changed;

    public IReadOnlySet<string> Effective
    {
        get { lock (_lock) return new HashSet<string>(_effective, StringComparer.Ordinal); }
    }

    public void Update(IEnumerable<string>? serverScopes, IEnumerable<string>? localScopes)
    {
        HashSet<string> snapshot;
        bool changed;
        lock (_lock)
        {
            if (serverScopes != null) _server = new HashSet<string>(serverScopes, StringComparer.Ordinal);
            if (localScopes != null) _local = new HashSet<string>(localScopes, StringComparer.Ordinal);
            var eff = new HashSet<string>(_server.Where(_local.Contains), StringComparer.Ordinal);
            changed = !eff.SetEquals(_effective);
            _effective = eff;
            snapshot = new HashSet<string>(eff, StringComparer.Ordinal);
        }
        if (changed) Changed?.Invoke(snapshot);
    }

    public void Clear() => Update(Array.Empty<string>(), Array.Empty<string>());

    public bool IsScopeGranted(string scope)
    {
        lock (_lock) return _effective.Contains(scope);
    }

    public bool IsAllowed(string activityType)
    {
        var scope = ConsentMap.RequiredScope(activityType);
        return scope != null && IsScopeGranted(scope);
    }
}
