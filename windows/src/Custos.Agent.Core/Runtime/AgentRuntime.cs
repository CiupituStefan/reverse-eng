using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Custos.Agent.Core.Api;
using Custos.Agent.Core.Commands;
using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;
using Custos.Agent.Core.Queue;
using Custos.Agent.Core.Storage;
using Custos.Agent.Core.Upload;

namespace Custos.Agent.Core.Runtime;

public enum AgentStatus { NotEnrolled, Active, Disconnected }

public sealed class AgentPlatform
{
    public required ISecretStore Secrets { get; init; }
    public required INotifier Notifier { get; init; }
    public required IDeviceInfoProvider DeviceInfo { get; init; }
    public IForegroundWindowProvider? Foreground { get; init; }
    public ISessionEventSource? Sessions { get; init; }
    public IUsbEventSource? Usb { get; init; }
    public IPrintEventSource? Print { get; init; }
    public INetworkConnectionProvider? Network { get; init; }
    public IFileWatcherFactory? Files { get; init; }
    public IScreenCapture? Screen { get; init; }
    public IInstalledAppsProvider? Apps { get; init; }
    /// <summary>Extra heartbeat permission rows (e.g. "PRINT_SERVICE_LOG": UNAVAILABLE).</summary>
    public Func<IEnumerable<PermissionStatus>>? ExtraPermissions { get; init; }
}

public sealed class AgentRuntimeOptions
{
    public required string DataDirectory { get; init; }
    public string Language { get; init; } = "ro";
    /// <summary>Creates the HTTP handler; receives optional SPKI pins. Tests inject a fake handler here.</summary>
    public Func<IReadOnlyCollection<string>?, HttpMessageHandler> HandlerFactory { get; init; } = pins => SpkiPinning.CreateHandler(pins);
    public TimeSpan UsageSampleInterval { get; init; } = TimeSpan.FromSeconds(5);
    public TimeSpan NetworkPollInterval { get; init; } = TimeSpan.FromSeconds(30);
    public TimeSpan UploadInterval { get; init; } = TimeSpan.FromSeconds(60);
    public TimeSpan InventoryInterval { get; init; } = TimeSpan.FromHours(24);
    public bool StartedAtLogon { get; init; }
    public string? UserName { get; init; }
}

public sealed record EnrollmentInput(
    string ServerUrl,
    string PairingCode,
    string DeviceName,
    string AcceptedBy,
    string PolicyVersion,
    IReadOnlyList<string> Scopes,
    IReadOnlyList<string>? SpkiPins = null);

/// <summary>
/// Orchestrates enrolment, heartbeat, policy, commands, upload, collectors and the 410 wipe.
/// All OS specifics come in through <see cref="AgentPlatform"/>.
/// </summary>
public sealed partial class AgentRuntime : IAsyncDisposable
{
    private readonly AgentRuntimeOptions _opt;
    private readonly AgentPlatform _platform;
    private readonly TimeProvider _time;
    private readonly JsonFileStore<AgentState> _stateStore;
    private readonly JsonFileStore<DevicePolicy> _policyStore;
    private readonly JsonFileStore<PolicyText> _policyTextStore;
    private readonly HttpMessageHandler _handler;
    private readonly SemaphoreSlim _wake = new(0, int.MaxValue);
    private readonly SemaphoreSlim _apiLock = new(1, 1);
    private readonly List<ICollector> _collectors;
    private readonly CommandDispatcher _dispatcher;
    private CustosApiClient? _api;
    private BatchUploader? _uploader;
    private DateTimeOffset _nextHeartbeat, _nextUpload, _nextInventory;
    private BatteryInfo? _lastBatteryReported;

    public IAgentLog Log { get; }
    public ConsentGate Gate { get; } = new();
    public OfflineEventQueue Queue { get; }
    public EventSink Sink { get; }
    public AgentState State { get; private set; }
    public DevicePolicy? Policy { get; private set; }
    public PolicyText? CachedPolicyText => _policyTextStore.Load();
    public AgentStatus Status { get; private set; }
    public DateTimeOffset? LastHeartbeatAt { get; private set; }
    public DrainResult? LastUpload { get; private set; }
    public string? LastError { get; private set; }
    public IReadOnlyList<ICollector> Collectors => _collectors;

    public event Action? StatusChanged;

    public AgentRuntime(AgentRuntimeOptions options, AgentPlatform platform, IAgentLog? log = null, TimeProvider? time = null)
    {
        _opt = options;
        _platform = platform;
        _time = time ?? TimeProvider.System;
        Log = log ?? NullLog.Instance;
        Directory.CreateDirectory(options.DataDirectory);
        _stateStore = new JsonFileStore<AgentState>(Path.Combine(options.DataDirectory, "state.json"));
        _policyStore = new JsonFileStore<DevicePolicy>(Path.Combine(options.DataDirectory, "policy.json"));
        _policyTextStore = new JsonFileStore<PolicyText>(Path.Combine(options.DataDirectory, "policy-text.json"));
        Queue = new OfflineEventQueue(Path.Combine(options.DataDirectory, "queue.db"), _time);
        Sink = new EventSink(Queue, Gate, Log);

        State = _stateStore.Load() ?? new AgentState();
        _handler = options.HandlerFactory(State.SpkiPins.Count > 0 ? State.SpkiPins : null);

        _collectors = new List<ICollector>
        {
            new UsageCollector(platform.Foreground, Gate, platform.Notifier, Sink, Log, _time, options.UsageSampleInterval),
            new SessionCollector(platform.Sessions, Sink, Log, _time, options.StartedAtLogon, options.UserName),
            new UsbCollector(platform.Usb, Sink, Log, _time),
            new PrintCollector(platform.Print, Sink, Log, _time),
            new FileCollector(platform.Files, Sink, Log, _time),
            new NetworkCollector(platform.Network, Sink, Log, _time, options.NetworkPollInterval),
        };

        _dispatcher = new CommandDispatcher(_time, Log);
        var screenshot = new ScreenshotCommandHandler(Gate, () => Policy, platform.Notifier, platform.Screen,
            async (img, at, cmdId, ct) => (await Api.UploadScreenshotAsync(img.Bytes, img.MediaType, at, cmdId, ct).ConfigureAwait(false)).Id, _time);
        _dispatcher.Register(CommandTypes.CaptureScreenshot, screenshot.HandleAsync);
        _dispatcher.Register(CommandTypes.SyncNow, (_, _) => { RequestSync(); return Task.FromResult(CommandDispatcher.Ok()); });
        _dispatcher.Register(CommandTypes.RefreshPolicy, async (_, ct) => { await RefreshPolicyAsync(ct).ConfigureAwait(false); return CommandDispatcher.Ok(); });
        _dispatcher.Register(CommandTypes.ShowMessage, (c, _) =>
        {
            var title = c.Payload?["title"]?.GetValue<string>() ?? "Custos";
            var body = c.Payload?["body"]?.GetValue<string>() ?? "";
            platform.Notifier.ShowMessage(title, body);
            return Task.FromResult(CommandDispatcher.Ok("Message shown."));
        });
        // LOCATE_NOW is intentionally not registered: the Windows agent does not implement LOCATION.

        Gate.Changed += _ => ApplyCollectors();

        var token = platform.Secrets.Get(SecretKeys.DeviceToken);
        if (State.Disconnected) Status = AgentStatus.Disconnected;
        else if (token != null && State.DeviceId != null && State.ServerUrl != null)
        {
            Status = AgentStatus.Active;
            Policy = _policyStore.Load();
            CreateApi(State.ServerUrl);
            Gate.Update(Policy?.ConsentedScopes ?? Array.Empty<string>(), State.LocalScopes);
        }
        else Status = AgentStatus.NotEnrolled;
    }

    public CustosApiClient Api => _api ?? throw new InvalidOperationException("Not enrolled.");

    private void CreateApi(string serverUrl)
    {
        _api = new CustosApiClient(_handler, serverUrl, () => _platform.Secrets.Get(SecretKeys.DeviceToken));
        _uploader = new BatchUploader(Queue, _api, Gate, Log);
        _uploader.ConsentMismatch += () => { _ = SafeAsync(RefreshPolicyAsync); };
    }

    // ---------------------------------------------------------------- enrolment

    public async Task<PolicyText> FetchPolicyTextAsync(string serverUrl, CancellationToken ct)
    {
        var client = new CustosApiClient(_handler, serverUrl, () => null);
        var text = await client.GetPolicyTextAsync(_opt.Language, ct).ConfigureAwait(false);
        _policyTextStore.Save(text);
        return text;
    }

    [GeneratedRegex("^[A-Z2-9]{8}$", RegexOptions.CultureInvariant)]
    private static partial Regex PairingCodeRegex();

    public static string NormalizePairingCode(string code)
    {
        var c = new string(code.Where(ch => ch != '-' && !char.IsWhiteSpace(ch)).ToArray()).ToUpperInvariant();
        if (!PairingCodeRegex().IsMatch(c)) throw new ArgumentException("Pairing code must be 8 characters A–Z / 2–9 (e.g. K7Q2-9MZX).");
        return c;
    }

    public static IReadOnlyList<string> ValidateScopes(IEnumerable<string> scopes)
    {
        var list = scopes.Distinct().ToList();
        if (!list.Contains(ConsentScopes.DeviceInfo)) throw new ArgumentException("DEVICE_INFO consent is required.");
        var unsupported = list.Where(s => !ConsentScopes.SupportedOnWindows.Contains(s)).ToList();
        if (unsupported.Count > 0) throw new ArgumentException($"Scopes not supported on Windows: {string.Join(", ", unsupported)}");
        return list;
    }

    public async Task EnrollAsync(EnrollmentInput input, CancellationToken ct)
    {
        if (Status == AgentStatus.Active) throw new InvalidOperationException("Already enrolled.");
        var code = NormalizePairingCode(input.PairingCode);
        var scopes = ValidateScopes(input.Scopes);
        if (string.IsNullOrWhiteSpace(input.AcceptedBy)) throw new ArgumentException("The name of the person accepting is required.");

        var di = _platform.DeviceInfo;
        var client = new CustosApiClient(_handler, input.ServerUrl, () => null);
        var req = new EnrollRequest(code, Platforms.Windows,
            string.IsNullOrWhiteSpace(input.DeviceName) ? di.DeviceName : input.DeviceName.Trim(),
            di.Model, di.OsVersion, AgentInfo.Version, HardwareId.Hash(di.RawHardwareId),
            new ConsentPayload(input.PolicyVersion, input.AcceptedBy.Trim(), _time.GetUtcNow(), scopes));
        var resp = await client.EnrollAsync(req, ct).ConfigureAwait(false);

        _platform.Secrets.Set(SecretKeys.DeviceToken, resp.DeviceToken);
        State = new AgentState
        {
            ServerUrl = client.BaseUri.ToString(),
            DeviceId = resp.DeviceId,
            LocalScopes = scopes,
            AcceptedBy = input.AcceptedBy.Trim(),
            ConsentPolicyVersion = input.PolicyVersion,
            SpkiPins = input.SpkiPins ?? Array.Empty<string>(),
            EnrolledAt = _time.GetUtcNow(),
            HeartbeatIntervalSec = resp.HeartbeatIntervalSec,
        };
        _stateStore.Save(State);
        Queue.Clear();
        CreateApi(State.ServerUrl);
        Status = AgentStatus.Active;
        ApplyPolicy(resp.Policy);
        Gate.Update(resp.Policy.ConsentedScopes, scopes);
        ApplyCollectors();
        Sink.Submit(ActivityTypes.Agent, _time.GetUtcNow(), null, EventData.Agent(AgentKinds.Started, "Enrolled"));
        Log.Info("Enrolled successfully.");
        RequestSync();
        StatusChanged?.Invoke();
    }

    // ---------------------------------------------------------------- consent / disconnect

    /// <summary>
    /// Change consent from the device (API 3.12). Withdrawals take effect locally immediately — collectors stop and
    /// queued data of withdrawn scopes is deleted — even if the server cannot be reached right now.
    /// </summary>
    public async Task ChangeConsentAsync(IReadOnlyList<string> scopes, CancellationToken ct)
    {
        if (Status != AgentStatus.Active) throw new InvalidOperationException("Not enrolled.");
        var list = ValidateScopes(scopes);
        var removed = State.LocalScopes.Except(list).ToList();
        State = State with { LocalScopes = list };
        _stateStore.Save(State);
        Gate.Update(null, list);
        var purged = Queue.RemoveTypes(removed.SelectMany(ConsentMap.TypesForScope));
        if (purged > 0) Log.Info($"Deleted {purged} queued events for withdrawn scopes.");

        await CallAsync(c => Api.PutConsentAsync(new ConsentUpdateRequest(
            State.ConsentPolicyVersion ?? CachedPolicyText?.PolicyVersion ?? "", State.AcceptedBy ?? "", list), c), ct).ConfigureAwait(false);
        await RefreshPolicyAsync(ct).ConfigureAwait(false);
    }

    /// <summary>User-initiated disconnect (API 3.13). Local data is wiped even if the server is unreachable. Returns true if the server confirmed.</summary>
    public async Task<bool> DisconnectAsync(CancellationToken ct)
    {
        bool confirmed = false;
        if (Status == AgentStatus.Active)
        {
            try
            {
                await _apiLock.WaitAsync(ct).ConfigureAwait(false);
                try { await Api.DeleteDeviceAsync(ct).ConfigureAwait(false); confirmed = true; }
                finally { _apiLock.Release(); }
            }
            catch (DeviceRevokedException) { confirmed = true; }
            catch (Exception ex) when (ex is ApiException or ApiTransportException)
            {
                Log.Warn($"Server did not confirm disconnect: {ex.Message}");
            }
        }
        Wipe(byServer: false);
        return confirmed;
    }

    /// <summary>HTTP 410 from any call: stop collection, wipe token + queue, show "disconnected" (agent rule 6).</summary>
    public void HandleRevoked()
    {
        if (Status == AgentStatus.Disconnected) return;
        Log.Warn("Server returned 410: device revoked. Wiping local data.");
        Wipe(byServer: true);
    }

    private void Wipe(bool byServer)
    {
        Status = AgentStatus.Disconnected;
        foreach (var c in _collectors) c.Stop();
        Gate.Clear();
        _platform.Secrets.Delete(SecretKeys.DeviceToken);
        Queue.Clear();
        _policyStore.Delete();
        Policy = null;
        State = new AgentState { ServerUrl = State.ServerUrl, Disconnected = true };
        _stateStore.Save(State);
        _api = null;
        _uploader = null;
        _platform.Notifier.ShowMessage("Custos", byServer
            ? "Dispozitivul a fost deconectat de administrator. Monitorizarea s-a oprit și datele locale au fost șterse."
            : "Dispozitivul a fost deconectat. Monitorizarea s-a oprit și datele locale au fost șterse.");
        StatusChanged?.Invoke();
    }

    /// <summary>After a disconnect, allow enrolling again (the user explicitly chose "Re-enrol").</summary>
    public void ResetToNotEnrolled()
    {
        if (Status != AgentStatus.Disconnected) return;
        State = new AgentState { ServerUrl = State.ServerUrl };
        _stateStore.Save(State);
        Status = AgentStatus.NotEnrolled;
        StatusChanged?.Invoke();
    }

    // ---------------------------------------------------------------- periodic work

    public void RequestSync()
    {
        _nextHeartbeat = DateTimeOffset.MinValue;
        _nextUpload = DateTimeOffset.MinValue;
        _wake.Release();
    }

    public async Task RunAsync(CancellationToken ct)
    {
        if (Status == AgentStatus.Active)
        {
            ApplyCollectors();
            Sink.Submit(ActivityTypes.Agent, _time.GetUtcNow(), null, EventData.Agent(AgentKinds.Started, null));
        }
        while (!ct.IsCancellationRequested)
        {
            TimeSpan wait = TimeSpan.FromSeconds(30);
            if (Status == AgentStatus.Active)
            {
                var now = _time.GetUtcNow();
                if (now >= _nextHeartbeat)
                {
                    var ok = await SafeAsync(HeartbeatOnceAsync).ConfigureAwait(false);
                    var interval = TimeSpan.FromSeconds(Math.Clamp(State.HeartbeatIntervalSec, 30, 3600));
                    _nextHeartbeat = _time.GetUtcNow() + (ok ? interval : TimeSpan.FromSeconds(Math.Min(60, interval.TotalSeconds)));
                }
                if (Status == AgentStatus.Active && Queue.Count > 0 && _time.GetUtcNow() >= _nextUpload)
                {
                    var r = await UploadOnceAsync(ct).ConfigureAwait(false);
                    _nextUpload = _time.GetUtcNow() + (r.RetryAfter ?? _opt.UploadInterval);
                }
                if (Status == AgentStatus.Active && _time.GetUtcNow() >= _nextInventory)
                {
                    await SafeAsync(SyncInventoryAsync).ConfigureAwait(false);
                    _nextInventory = _time.GetUtcNow() + _opt.InventoryInterval;
                }
                var next = new[] { _nextHeartbeat, Queue.Count > 0 ? _nextUpload : DateTimeOffset.MaxValue }.Min();
                var delta = next - _time.GetUtcNow();
                wait = delta < TimeSpan.FromSeconds(1) ? TimeSpan.FromSeconds(1) : delta > _opt.UploadInterval ? _opt.UploadInterval : delta;
            }
            try { await _wake.WaitAsync(wait, ct).ConfigureAwait(false); }
            catch (OperationCanceledException) { break; }
        }
    }

    public async Task HeartbeatOnceAsync(CancellationToken ct)
    {
        var di = _platform.DeviceInfo;
        var battery = SafeGet(di.GetBattery);
        var req = new HeartbeatRequest(AgentInfo.Version, di.OsVersion, battery, SafeGet(di.GetNetworkKind) ?? NetworkKinds.Unknown, BuildPermissions());
        var resp = await CallAsync(c => Api.HeartbeatAsync(req, c), ct).ConfigureAwait(false);
        LastHeartbeatAt = _time.GetUtcNow();
        if (resp.HeartbeatIntervalSec > 0 && resp.HeartbeatIntervalSec != State.HeartbeatIntervalSec)
        {
            State = State with { HeartbeatIntervalSec = resp.HeartbeatIntervalSec };
            _stateStore.Save(State);
        }
        ReportBattery(battery);
        if (Policy == null || resp.PolicyVersion != Policy.Version) await RefreshPolicyAsync(ct).ConfigureAwait(false);
        if (resp.PendingCommands > 0) await ProcessCommandsAsync(ct).ConfigureAwait(false);
        StatusChanged?.Invoke();
    }

    private void ReportBattery(BatteryInfo? b)
    {
        if (b == null) return;
        var last = _lastBatteryReported;
        if (last == null || Math.Abs(last.Level - b.Level) >= 0.05 || last.Charging != b.Charging)
        {
            if (Sink.Submit(ActivityTypes.Battery, _time.GetUtcNow(), null, EventData.Battery(b.Level, b.Charging)))
                _lastBatteryReported = b;
        }
    }

    public IReadOnlyList<PermissionStatus> BuildPermissions()
    {
        var eff = Gate.Effective;
        var list = new List<PermissionStatus>();
        foreach (var c in _collectors)
        {
            string state = !c.IsAvailable ? PermissionStates.Unavailable
                : !c.Scopes.Any(eff.Contains) ? PermissionStates.NotRequested
                : c.IsRunning ? PermissionStates.Granted
                : c.LastError != null ? PermissionStates.Denied : PermissionStates.NotRequested;
            list.Add(new PermissionStatus(c.Name, state));
        }
        list.Add(new PermissionStatus("SCREEN_CAPTURE", _platform.Screen == null ? PermissionStates.Unavailable
            : eff.Contains(ConsentScopes.Screenshots) ? PermissionStates.Granted : PermissionStates.NotRequested));
        list.Add(new PermissionStatus("INSTALLED_APPS", _platform.Apps == null ? PermissionStates.Unavailable
            : eff.Contains(ConsentScopes.AppInventory) ? PermissionStates.Granted : PermissionStates.NotRequested));
        if (_platform.ExtraPermissions != null)
        {
            try { list.AddRange(_platform.ExtraPermissions()); } catch (Exception ex) { Log.Error("Permission probe failed", ex); }
        }
        return list.Take(64).Select(p => p with { Name = p.Name.Length > 100 ? p.Name[..100] : p.Name }).ToList();
    }

    public async Task RefreshPolicyAsync(CancellationToken ct)
    {
        var policy = await CallAsync(c => Api.GetPolicyAsync(c), ct).ConfigureAwait(false);
        ApplyPolicy(policy);
        Gate.Update(policy.ConsentedScopes, null);
        ApplyCollectors();
        StatusChanged?.Invoke();
    }

    private void ApplyPolicy(DevicePolicy policy)
    {
        Policy = policy;
        _policyStore.Save(policy);
        foreach (var c in _collectors.Where(c => c.IsRunning)) c.OnPolicyChanged(policy);
        // Purge anything queued for scopes the server no longer has consent for.
        var notConsented = ConsentScopes.All.Except(policy.ConsentedScopes);
        Queue.RemoveTypes(notConsented.SelectMany(ConsentMap.TypesForScope));
    }

    public async Task ProcessCommandsAsync(CancellationToken ct)
    {
        var resp = await CallAsync(c => Api.GetCommandsAsync(c), ct).ConfigureAwait(false);
        foreach (var cmd in resp.Commands)
        {
            var result = await _dispatcher.DispatchAsync(cmd, ct).ConfigureAwait(false);
            Log.Info($"Command {cmd.Type} -> {result.Status}");
            if (Status != AgentStatus.Active) return;
            await CallAsync(async c => { await Api.PostCommandResultAsync(cmd.Id, result, c).ConfigureAwait(false); return 0; }, ct).ConfigureAwait(false);
        }
    }

    public async Task<DrainResult> UploadOnceAsync(CancellationToken ct)
    {
        if (_uploader == null) return new DrainResult(DrainOutcome.Empty, 0, 0, null, "not enrolled");
        DrainResult r;
        await _apiLock.WaitAsync(ct).ConfigureAwait(false);
        try { r = await _uploader.DrainAsync(ct).ConfigureAwait(false); }
        finally { _apiLock.Release(); }
        LastUpload = r;
        if (r.Outcome == DrainOutcome.Revoked) HandleRevoked();
        else if (r.Outcome is DrainOutcome.RetryLater or DrainOutcome.Unauthorized) LastError = r.Message;
        StatusChanged?.Invoke();
        return r;
    }

    public async Task SyncInventoryAsync(CancellationToken ct)
    {
        if (_platform.Apps == null || !Gate.IsScopeGranted(ConsentScopes.AppInventory)) return;
        var apps = _platform.Apps.GetInstalledApplications();
        var r = await CallAsync(c => Api.PutApplicationsAsync(apps, c), ct).ConfigureAwait(false);
        Log.Info($"Inventory synced: {r?.Count} apps (+{r?.Added} / -{r?.Removed}).");
    }

    public CommandDispatcher Dispatcher => _dispatcher;

    // ---------------------------------------------------------------- helpers

    public void ApplyCollectors()
    {
        var eff = Gate.Effective;
        var policy = Policy ?? new DevicePolicy();
        foreach (var c in _collectors)
        {
            var shouldRun = Status == AgentStatus.Active && c.IsAvailable && c.Scopes.Any(eff.Contains);
            if (shouldRun && !c.IsRunning) c.Start(policy);
            else if (!shouldRun && c.IsRunning) c.Stop();
        }
    }

    /// <summary>Runs an API call; a 410 anywhere triggers the wipe and is rethrown.</summary>
    private async Task<T> CallAsync<T>(Func<CancellationToken, Task<T>> call, CancellationToken ct)
    {
        var revoked = false;
        await _apiLock.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            return await call(ct).ConfigureAwait(false);
        }
        catch (DeviceRevokedException)
        {
            revoked = true;
            throw;
        }
        finally
        {
            _apiLock.Release();
            if (revoked) HandleRevoked();
        }
    }

    private Task CallAsync(Func<CancellationToken, Task> call, CancellationToken ct)
        => CallAsync<int>(async c => { await call(c).ConfigureAwait(false); return 0; }, ct);

    private async Task<bool> SafeAsync(Func<CancellationToken, Task> work)
    {
        try
        {
            await work(CancellationToken.None).ConfigureAwait(false);
            return true;
        }
        catch (DeviceRevokedException) { return false; }
        catch (Exception ex)
        {
            LastError = ex.Message;
            Log.Error("Background operation failed", ex);
            return false;
        }
    }

    private T? SafeGet<T>(Func<T> f)
    {
        try { return f(); }
        catch (Exception ex) { Log.Error("Device info probe failed", ex); return default; }
    }

    private int _disposed;

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 1) return;
        if (Status == AgentStatus.Active)
        {
            Sink.Submit(ActivityTypes.Agent, _time.GetUtcNow(), null, EventData.Agent(AgentKinds.Stopped, null));
        }
        foreach (var c in _collectors) c.Dispose();
        if (Status == AgentStatus.Active)
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            try { await UploadOnceAsync(cts.Token).ConfigureAwait(false); } catch { /* best effort on exit */ }
        }
        Queue.Dispose();
        _handler.Dispose();
    }
}
