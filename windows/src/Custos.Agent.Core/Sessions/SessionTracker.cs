using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Core.Sessions;

/// <summary>
/// Normalises raw session notifications: drops duplicates of the same kind that arrive within
/// <see cref="DedupeWindow"/> (Windows can fire SessionSwitch + WTS for the same transition),
/// drops a LOCK while already locked / UNLOCK while not locked, and tracks lock state so the
/// usage aggregator can stop counting while the workstation is locked.
/// </summary>
public sealed class SessionTracker
{
    private string? _lastKind;
    private DateTimeOffset _lastAt;

    public TimeSpan DedupeWindow { get; }
    public bool IsLocked { get; private set; }

    public SessionTracker(TimeSpan? dedupeWindow = null) => DedupeWindow = dedupeWindow ?? TimeSpan.FromSeconds(3);

    private static readonly HashSet<string> Known = new(StringComparer.Ordinal)
    {
        SessionKinds.Logon, SessionKinds.Logoff, SessionKinds.Lock, SessionKinds.Unlock, SessionKinds.Boot, SessionKinds.Shutdown,
    };

    /// <summary>Returns the change to report, or null if it should be suppressed.</summary>
    public SessionChange? Process(SessionChange change)
    {
        if (!Known.Contains(change.Kind)) return null;
        if (_lastKind == change.Kind && (change.At - _lastAt).Duration() < DedupeWindow) return null;
        if (change.Kind == SessionKinds.Lock && IsLocked) return null;
        if (change.Kind == SessionKinds.Unlock && !IsLocked) return null;

        IsLocked = change.Kind switch
        {
            SessionKinds.Lock => true,
            SessionKinds.Unlock or SessionKinds.Logon => false,
            _ => IsLocked,
        };
        _lastKind = change.Kind;
        _lastAt = change.At;
        return change;
    }
}
