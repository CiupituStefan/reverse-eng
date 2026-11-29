using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Files;
using Custos.Agent.Core.Network;
using Custos.Agent.Core.Platform;
using Custos.Agent.Core.Policy;
using Custos.Agent.Core.Sessions;
using Custos.Agent.Core.Usage;
using Custos.Agent.Core.Usb;

namespace Custos.Agent.Core.Runtime;

/// <summary>A data collector bound to one or more consent scopes. Started only while a scope is consented.</summary>
public interface ICollector : IDisposable
{
    string Name { get; }
    /// <summary>The collector runs if ANY of these scopes is effective.</summary>
    IReadOnlyList<string> Scopes { get; }
    bool IsAvailable { get; }
    bool IsRunning { get; }
    string? LastError { get; }
    void Start(DevicePolicy policy);
    void Stop();
    void OnPolicyChanged(DevicePolicy policy);
}

public abstract class CollectorBase : ICollector
{
    protected readonly EventSink Sink;
    protected readonly IAgentLog Log;
    protected readonly TimeProvider Time;

    protected CollectorBase(EventSink sink, IAgentLog log, TimeProvider time)
    {
        Sink = sink;
        Log = log;
        Time = time;
    }

    public abstract string Name { get; }
    public abstract IReadOnlyList<string> Scopes { get; }
    public virtual bool IsAvailable => true;
    public bool IsRunning { get; private set; }
    public string? LastError { get; protected set; }

    public void Start(DevicePolicy policy)
    {
        if (IsRunning) return;
        try
        {
            OnStart(policy);
            IsRunning = true;
            LastError = null;
            Log.Info($"Collector {Name} started.");
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            Log.Error($"Collector {Name} failed to start", ex);
            try { OnStop(); } catch { /* best effort */ }
        }
    }

    public void Stop()
    {
        if (!IsRunning) return;
        try { OnStop(); }
        catch (Exception ex) { Log.Error($"Collector {Name} failed to stop cleanly", ex); }
        IsRunning = false;
        Log.Info($"Collector {Name} stopped.");
    }

    public virtual void OnPolicyChanged(DevicePolicy policy) { }
    protected abstract void OnStart(DevicePolicy policy);
    protected abstract void OnStop();
    public virtual void Dispose() => Stop();
}

/// <summary>Foreground-app sampling -> APP_USAGE segments; also feeds the warn-only parental evaluator.</summary>
public sealed class UsageCollector : CollectorBase
{
    private readonly IForegroundWindowProvider? _provider;
    private readonly ConsentGate _gate;
    private readonly INotifier _notifier;
    private readonly TimeSpan _interval;
    private readonly object _lock = new();
    private ITimer? _timer;
    private DateTimeOffset? _lastTick;

    public UsageAggregator Aggregator { get; } = new();
    public ParentalPolicyEvaluator Evaluator { get; } = new();

    public UsageCollector(IForegroundWindowProvider? provider, ConsentGate gate, INotifier notifier, EventSink sink, IAgentLog log, TimeProvider time, TimeSpan? interval = null)
        : base(sink, log, time)
    {
        _provider = provider;
        _gate = gate;
        _notifier = notifier;
        _interval = interval ?? TimeSpan.FromSeconds(5);
    }

    public override string Name => "FOREGROUND_APP";
    public override IReadOnlyList<string> Scopes { get; } = new[] { ConsentScopes.AppUsage, ConsentScopes.ParentalControls };
    public override bool IsAvailable => _provider != null;

    protected override void OnStart(DevicePolicy policy)
    {
        if (_provider == null) throw new InvalidOperationException("No foreground window provider.");
        Evaluator.UpdatePolicy(policy);
        _lastTick = null;
        _timer = Time.CreateTimer(_ => SafeTick(), null, _interval, _interval);
    }

    protected override void OnStop()
    {
        _timer?.Dispose();
        _timer = null;
        lock (_lock) EmitSegments(Aggregator.Flush(Time.GetUtcNow()));
    }

    public override void OnPolicyChanged(DevicePolicy policy) => Evaluator.UpdatePolicy(policy);

    private void SafeTick()
    {
        try { Tick(Time.GetUtcNow()); }
        catch (Exception ex) { LastError = ex.Message; Log.Error("Foreground sampling failed", ex); }
    }

    /// <summary>One sampling step (public for tests).</summary>
    public void Tick(DateTimeOffset now)
    {
        lock (_lock)
        {
            var app = _provider?.GetForegroundApp();
            EmitSegments(Aggregator.AddSample(app, now));

            var elapsed = _lastTick is { } lt ? now - lt : _interval;
            if (elapsed > _interval * 3) elapsed = _interval;
            _lastTick = now;

            if (app != null && _gate.IsScopeGranted(ConsentScopes.ParentalControls))
            {
                foreach (var v in Evaluator.OnSample(app, now, elapsed))
                {
                    Sink.Submit(ActivityTypes.PolicyViolation, now, null, EventData.PolicyViolation(v.Rule, v.PackageName, v.Detail));
                    _notifier.ShowMessage("Custos", v.UserMessage);
                }
            }
        }
    }

    private void EmitSegments(IReadOnlyList<UsageSegment> segments)
    {
        foreach (var s in segments)
            Sink.Submit(ActivityTypes.AppUsage, s.Start, s.End, EventData.AppUsage(s.PackageName, s.AppName, s.DurationSec));
    }
}

public sealed class SessionCollector : CollectorBase
{
    private readonly ISessionEventSource? _source;
    private readonly bool _reportLogonOnStart;
    private readonly string? _userName;
    private bool _logonReported;
    public SessionTracker Tracker { get; } = new();

    public SessionCollector(ISessionEventSource? source, EventSink sink, IAgentLog log, TimeProvider time, bool reportLogonOnStart = false, string? userName = null)
        : base(sink, log, time)
    {
        _source = source;
        _reportLogonOnStart = reportLogonOnStart;
        _userName = userName;
    }

    public override string Name => "SESSION_EVENTS";
    public override IReadOnlyList<string> Scopes { get; } = new[] { ConsentScopes.Sessions };
    public override bool IsAvailable => _source != null;

    protected override void OnStart(DevicePolicy policy)
    {
        if (_source == null) throw new InvalidOperationException("No session event source.");
        _source.SessionChanged += OnChange;
        _source.Start();
        if (_reportLogonOnStart && !_logonReported)
        {
            _logonReported = true;
            OnChange(new SessionChange(SessionKinds.Logon, _userName, Time.GetUtcNow()));
        }
    }

    protected override void OnStop()
    {
        if (_source == null) return;
        _source.SessionChanged -= OnChange;
        _source.Stop();
    }

    public void OnChange(SessionChange c)
    {
        var accepted = Tracker.Process(c);
        if (accepted != null)
            Sink.Submit(ActivityTypes.Session, accepted.At, null, EventData.Session(accepted.Kind, accepted.UserName));
    }
}

public sealed class UsbCollector : CollectorBase
{
    private readonly IUsbEventSource? _source;

    public UsbCollector(IUsbEventSource? source, EventSink sink, IAgentLog log, TimeProvider time) : base(sink, log, time) => _source = source;

    public override string Name => "USB_PNP_EVENTS";
    public override IReadOnlyList<string> Scopes { get; } = new[] { ConsentScopes.Usb };
    public override bool IsAvailable => _source != null;

    protected override void OnStart(DevicePolicy policy)
    {
        if (_source == null) throw new InvalidOperationException("No USB event source.");
        _source.Changed += OnChange;
        _source.Start();
    }

    protected override void OnStop()
    {
        if (_source == null) return;
        _source.Changed -= OnChange;
        _source.Stop();
    }

    public void OnChange(UsbChange c)
    {
        if (!UsbDeviceIdParser.ShouldReport(c.PnpDeviceId)) return;
        var ids = UsbDeviceIdParser.Parse(c.PnpDeviceId);
        Sink.Submit(ActivityTypes.Usb, c.At, null, EventData.Usb(c.Kind, string.IsNullOrWhiteSpace(c.DeviceName) ? "USB device" : c.DeviceName,
            ids.VendorId, ids.ProductId, ids.Serial));
    }
}

public sealed class PrintCollector : CollectorBase
{
    private readonly IPrintEventSource? _source;

    public PrintCollector(IPrintEventSource? source, EventSink sink, IAgentLog log, TimeProvider time) : base(sink, log, time) => _source = source;

    public override string Name => "PRINT_JOBS";
    public override IReadOnlyList<string> Scopes { get; } = new[] { ConsentScopes.Print };
    public override bool IsAvailable => _source != null;

    protected override void OnStart(DevicePolicy policy)
    {
        if (_source == null) throw new InvalidOperationException("No print event source.");
        _source.JobCreated += OnJob;
        _source.Start();
    }

    protected override void OnStop()
    {
        if (_source == null) return;
        _source.JobCreated -= OnJob;
        _source.Stop();
    }

    public void OnJob(PrintJob j)
    {
        if (string.IsNullOrWhiteSpace(j.PrinterName)) return;
        Sink.Submit(ActivityTypes.Print, j.At, null, EventData.Print(j.PrinterName, j.DocumentName, j.Pages is >= 0 ? j.Pages : null, j.UserName));
    }
}

/// <summary>FILE events: one watcher per admin-authorised folder in policy.watchedFolders, nothing else.</summary>
public sealed class FileCollector : CollectorBase
{
    private readonly IFileWatcherFactory? _factory;
    private readonly List<IFileWatcher> _watchers = new();
    private readonly object _lock = new();
    private FileEventFilter _filter = new(Array.Empty<string>());
    private IReadOnlyList<string> _folders = Array.Empty<string>();

    public FileCollector(IFileWatcherFactory? factory, EventSink sink, IAgentLog log, TimeProvider time) : base(sink, log, time) => _factory = factory;

    public override string Name => "FILE_WATCHER";
    public override IReadOnlyList<string> Scopes { get; } = new[] { ConsentScopes.Files };
    public override bool IsAvailable => _factory != null;
    public IReadOnlyList<string> ActiveRoots { get { lock (_lock) return _filter.Roots.ToList(); } }

    protected override void OnStart(DevicePolicy policy) => Rebuild(policy.WatchedFolders);

    protected override void OnStop()
    {
        lock (_lock)
        {
            foreach (var w in _watchers) w.Dispose();
            _watchers.Clear();
            _filter = new FileEventFilter(Array.Empty<string>());
            _folders = Array.Empty<string>();
        }
    }

    public override void OnPolicyChanged(DevicePolicy policy)
    {
        if (IsRunning && !policy.WatchedFolders.SequenceEqual(_folders)) Rebuild(policy.WatchedFolders);
    }

    private void Rebuild(IReadOnlyList<string> folders)
    {
        if (_factory == null) throw new InvalidOperationException("No file watcher factory.");
        lock (_lock)
        {
            foreach (var w in _watchers) w.Dispose();
            _watchers.Clear();
            _folders = folders.ToList();
            _filter = new FileEventFilter(folders);
            foreach (var (root, reason) in _filter.RejectedRoots) Log.Warn($"Watched folder refused ({reason}).");
            foreach (var root in _filter.Roots)
            {
                try
                {
                    var w = _factory.Watch(root);
                    w.Event += OnRaw;
                    w.Error += msg => { LastError = msg; Log.Warn($"File watcher error: {msg}"); };
                    _watchers.Add(w);
                }
                catch (Exception ex)
                {
                    LastError = ex.Message;
                    Log.Error("Could not watch an authorised folder", ex);
                }
            }
        }
    }

    public void OnRaw(RawFileEvent e)
    {
        FileEventCandidate? c;
        lock (_lock) c = _filter.Process(e);
        if (c != null) Sink.Submit(ActivityTypes.File, c.At, null, EventData.File(c.Kind, c.Path, c.OldPath, c.WatchedRoot));
    }
}

public sealed class NetworkCollector : CollectorBase
{
    private readonly INetworkConnectionProvider? _provider;
    private readonly TimeSpan _interval;
    private readonly object _lock = new();
    private ITimer? _timer;
    public NetworkConnectionDiff Diff { get; } = new();

    public NetworkCollector(INetworkConnectionProvider? provider, EventSink sink, IAgentLog log, TimeProvider time, TimeSpan? interval = null)
        : base(sink, log, time)
    {
        _provider = provider;
        _interval = interval ?? TimeSpan.FromSeconds(30);
    }

    public override string Name => "TCP_CONNECTION_TABLE";
    public override IReadOnlyList<string> Scopes { get; } = new[] { ConsentScopes.Network };
    public override bool IsAvailable => _provider != null;

    protected override void OnStart(DevicePolicy policy)
    {
        if (_provider == null) throw new InvalidOperationException("No connection provider.");
        _timer = Time.CreateTimer(_ => SafePoll(), null, TimeSpan.FromSeconds(1), _interval);
    }

    protected override void OnStop()
    {
        _timer?.Dispose();
        _timer = null;
    }

    private void SafePoll()
    {
        try { Poll(Time.GetUtcNow()); }
        catch (Exception ex) { LastError = ex.Message; Log.Error("Connection table poll failed", ex); }
    }

    public void Poll(DateTimeOffset now)
    {
        lock (_lock)
        {
            foreach (var c in Diff.Update(_provider!.GetConnections(), now))
                Sink.Submit(ActivityTypes.Network, now, null,
                    EventData.Network(c.ProcessName, c.Protocol, c.RemoteAddress, c.RemotePort, c.LocalPort, c.State));
        }
    }
}
