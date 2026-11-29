using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;
using Microsoft.Win32;

namespace Custos.Agent.Windows.Platform;

/// <summary>
/// Session events for the CURRENT interactive user via Microsoft.Win32.SystemEvents (which uses
/// WTSRegisterSessionNotification internally). A per-user process only sees its own session;
/// other users' logons are not observed (that would need a service — see README).
/// </summary>
public sealed class WindowsSessionEventSource : ISessionEventSource
{
    private bool _started;
    public event Action<SessionChange>? SessionChanged;

    public void Start()
    {
        if (_started) return;
        SystemEvents.SessionSwitch += OnSwitch;
        SystemEvents.SessionEnding += OnEnding;
        _started = true;
    }

    public void Stop()
    {
        if (!_started) return;
        SystemEvents.SessionSwitch -= OnSwitch;
        SystemEvents.SessionEnding -= OnEnding;
        _started = false;
    }

    private void OnSwitch(object? sender, SessionSwitchEventArgs e)
    {
        var kind = e.Reason switch
        {
            SessionSwitchReason.SessionLock => SessionKinds.Lock,
            SessionSwitchReason.SessionUnlock => SessionKinds.Unlock,
            SessionSwitchReason.SessionLogon => SessionKinds.Logon,
            SessionSwitchReason.SessionLogoff => SessionKinds.Logoff,
            _ => null,
        };
        if (kind != null) SessionChanged?.Invoke(new SessionChange(kind, Environment.UserName, DateTimeOffset.UtcNow));
    }

    private void OnEnding(object? sender, SessionEndingEventArgs e)
    {
        var kind = e.Reason == SessionEndReasons.SystemShutdown ? SessionKinds.Shutdown : SessionKinds.Logoff;
        SessionChanged?.Invoke(new SessionChange(kind, Environment.UserName, DateTimeOffset.UtcNow));
    }

    public void Dispose() => Stop();
}
