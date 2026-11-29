using System.Diagnostics.Eventing.Reader;
using System.Management;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Windows.Platform;

/// <summary>
/// USB connect/disconnect via WMI intrinsic events on Win32_PnPEntity (root\cimv2). Readable by a
/// standard interactive user; no admin rights needed. Filtering of interface children / hubs happens in Core.
/// </summary>
public sealed class WmiUsbEventSource : IUsbEventSource
{
    private ManagementEventWatcher? _created, _deleted;
    public event Action<UsbChange>? Changed;

    public void Start()
    {
        if (_created != null) return;
        _created = Watch("__InstanceCreationEvent", UsbKinds.Connected);
        _deleted = Watch("__InstanceDeletionEvent", UsbKinds.Disconnected);
    }

    private ManagementEventWatcher Watch(string eventClass, string kind)
    {
        var q = new WqlEventQuery($"SELECT * FROM {eventClass} WITHIN 2 WHERE TargetInstance ISA 'Win32_PnPEntity'");
        var w = new ManagementEventWatcher(new ManagementScope(@"\\.\root\cimv2"), q);
        w.EventArrived += (_, e) =>
        {
            if (e.NewEvent["TargetInstance"] is not ManagementBaseObject ti) return;
            var id = ti["PNPDeviceID"] as string;
            if (id == null || !id.StartsWith(@"USB\", StringComparison.OrdinalIgnoreCase)) return;
            Changed?.Invoke(new UsbChange(kind, (ti["Name"] as string) ?? "USB device", id, DateTimeOffset.UtcNow));
        };
        w.Start();
        return w;
    }

    public void Stop()
    {
        foreach (var w in new[] { _created, _deleted })
        {
            if (w == null) continue;
            try { w.Stop(); } catch (ManagementException) { }
            w.Dispose();
        }
        _created = _deleted = null;
    }

    public void Dispose() => Stop();
}

/// <summary>
/// Print jobs via WMI __InstanceCreationEvent on Win32_PrintJob (polled every second by WMI).
/// Limitations: very short jobs can be missed and TotalPages is often 0 while spooling.
/// Prefer <see cref="PrintServiceLogSource"/> when the PrintService/Operational log is enabled.
/// </summary>
public sealed class WmiPrintEventSource : IPrintEventSource
{
    private ManagementEventWatcher? _w;
    public event Action<PrintJob>? JobCreated;

    public void Start()
    {
        if (_w != null) return;
        var q = new WqlEventQuery("SELECT * FROM __InstanceCreationEvent WITHIN 1 WHERE TargetInstance ISA 'Win32_PrintJob'");
        _w = new ManagementEventWatcher(new ManagementScope(@"\\.\root\cimv2"), q);
        _w.EventArrived += (_, e) =>
        {
            if (e.NewEvent["TargetInstance"] is not ManagementBaseObject ti) return;
            var name = ti["Name"] as string ?? "";          // "PrinterName, JobId"
            var comma = name.LastIndexOf(',');
            var printer = comma > 0 ? name[..comma] : name;
            int? pages = ti["TotalPages"] is uint p && p > 0 ? (int)p : null;
            JobCreated?.Invoke(new PrintJob(printer, ti["Document"] as string, pages, ti["Owner"] as string, DateTimeOffset.UtcNow));
        };
        _w.Start();
    }

    public void Stop()
    {
        if (_w == null) return;
        try { _w.Stop(); } catch (ManagementException) { }
        _w.Dispose();
        _w = null;
    }

    public void Dispose() => Stop();
}

/// <summary>
/// Print jobs from the "Microsoft-Windows-PrintService/Operational" event log, event ID 307 ("document printed").
/// That log is DISABLED by default; an administrator must enable it once:
/// <c>wevtutil sl Microsoft-Windows-PrintService/Operational /e:true</c> (the installer offers this as an option).
/// </summary>
public sealed class PrintServiceLogSource : IPrintEventSource
{
    public const string LogName = "Microsoft-Windows-PrintService/Operational";
    private EventLogWatcher? _w;
    public event Action<PrintJob>? JobCreated;

    public static bool IsLogEnabled()
    {
        try
        {
            using var cfg = new EventLogConfiguration(LogName);
            return cfg.IsEnabled;
        }
        catch (EventLogException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    public void Start()
    {
        if (_w != null) return;
        _w = new EventLogWatcher(new EventLogQuery(LogName, PathType.LogName, "*[System[EventID=307]]"));
        _w.EventRecordWritten += (_, e) =>
        {
            using var r = e.EventRecord;
            if (r == null) return;
            // 307 properties: 0 JobId, 1 document, 2 owner, 3 client, 4 printer, 5 port, 6 bytes, 7 pages
            string? P(int i) => r.Properties.Count > i ? r.Properties[i].Value?.ToString() : null;
            int? pages = int.TryParse(P(7), out var n) ? n : null;
            var printer = P(4);
            if (string.IsNullOrEmpty(printer)) return;
            JobCreated?.Invoke(new PrintJob(printer, P(1), pages, P(2),
                r.TimeCreated is { } t ? new DateTimeOffset(t.ToUniversalTime(), TimeSpan.Zero) : DateTimeOffset.UtcNow));
        };
        _w.Enabled = true;
    }

    public void Stop()
    {
        if (_w == null) return;
        _w.Enabled = false;
        _w.Dispose();
        _w = null;
    }

    public void Dispose() => Stop();
}
