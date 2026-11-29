using Custos.Agent.Core.Contract;

namespace Custos.Agent.Core.Platform;

// All OS-specific behaviour sits behind these interfaces. The Windows project implements
// them with Win32 / WMI / DPAPI; tests use fakes.

/// <summary>What is in the foreground right now. Only the executable identity — never window titles.</summary>
public sealed record ForegroundApp(string PackageName, string AppName);

public interface IForegroundWindowProvider
{
    /// <summary>Returns null when nothing should be counted (no foreground window, workstation locked, or user idle).</summary>
    ForegroundApp? GetForegroundApp();
}

public sealed record SessionChange(string Kind, string? UserName, DateTimeOffset At);

public interface ISessionEventSource : IDisposable
{
    event Action<SessionChange>? SessionChanged;
    void Start();
    void Stop();
}

public sealed record UsbChange(string Kind, string DeviceName, string PnpDeviceId, DateTimeOffset At);

public interface IUsbEventSource : IDisposable
{
    event Action<UsbChange>? Changed;
    void Start();
    void Stop();
}

public sealed record PrintJob(string PrinterName, string? DocumentName, int? Pages, string? UserName, DateTimeOffset At);

public interface IPrintEventSource : IDisposable
{
    event Action<PrintJob>? JobCreated;
    void Start();
    void Stop();
}

public sealed record ConnectionInfo(
    string Protocol, string LocalAddress, int LocalPort, string RemoteAddress, int RemotePort, string State, int ProcessId, string? ProcessName);

public interface INetworkConnectionProvider
{
    IReadOnlyList<ConnectionInfo> GetConnections();
}

public sealed record RawFileEvent(string Kind, string FullPath, string? OldFullPath, DateTimeOffset At);

public interface IFileWatcher : IDisposable
{
    event Action<RawFileEvent>? Event;
    event Action<string>? Error;
}

public interface IFileWatcherFactory
{
    /// <summary>Watches exactly this root (recursively). Implementations must not watch anything else.</summary>
    IFileWatcher Watch(string root);
}

public sealed record CapturedImage(byte[] Bytes, string MediaType);

public interface IScreenCapture
{
    Task<CapturedImage> CaptureAsync(CancellationToken ct);
}

public interface ISecretStore
{
    string? Get(string key);
    void Set(string key, string value);
    void Delete(string key);
}

public interface INotifier
{
    /// <summary>A visible notice to the logged-in user that a screenshot is about to be taken. Must not return until it is visible.</summary>
    Task ShowCaptureNoticeAsync(CancellationToken ct);
    void ShowMessage(string title, string body);
}

public interface IDeviceInfoProvider
{
    string DeviceName { get; }
    string Model { get; }
    string OsVersion { get; }
    string? RawHardwareId { get; }
    BatteryInfo? GetBattery();
    string GetNetworkKind();
}

public interface IInstalledAppsProvider
{
    IReadOnlyList<ApplicationEntry> GetInstalledApplications();
}
