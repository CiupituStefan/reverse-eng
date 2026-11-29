using System.Text.Json.Nodes;
using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;
using Custos.Agent.Core.Runtime;

namespace Custos.Agent.Core.Commands;

public delegate Task<CommandResultRequest> CommandHandler(DeviceCommand command, CancellationToken ct);

/// <summary>Routes server commands (API 3.7) to handlers and always produces a result for 3.8.</summary>
public sealed class CommandDispatcher
{
    private readonly Dictionary<string, CommandHandler> _handlers = new(StringComparer.Ordinal);
    private readonly TimeProvider _time;
    private readonly IAgentLog _log;

    public CommandDispatcher(TimeProvider? time = null, IAgentLog? log = null)
    {
        _time = time ?? TimeProvider.System;
        _log = log ?? NullLog.Instance;
    }

    public void Register(string type, CommandHandler handler) => _handlers[type] = handler;

    public static CommandResultRequest Ok(string? message = null, JsonObject? data = null) => new(CommandResultStatus.Succeeded, message, data);
    public static CommandResultRequest Fail(string message) => new(CommandResultStatus.Failed, message, null);

    public async Task<CommandResultRequest> DispatchAsync(DeviceCommand command, CancellationToken ct)
    {
        if (command.ExpiresAt is { } exp && exp <= _time.GetUtcNow())
            return Fail("Command expired before it could be executed.");
        if (!_handlers.TryGetValue(command.Type, out var handler))
            return Fail($"Command {command.Type} is not supported by the Windows agent.");
        try
        {
            return await handler(command, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            _log.Error($"Command {command.Type} failed", ex);
            return Fail($"{ex.GetType().Name}: {ex.Message}");
        }
    }
}

/// <summary>
/// CAPTURE_SCREENSHOT: only if the SCREENSHOTS scope is consented AND policy.screenshotOnDemand is true.
/// The visible notice is shown to the logged-in user BEFORE the capture (API 3.9). At most one capture
/// per <see cref="MinInterval"/>.
/// </summary>
public sealed class ScreenshotCommandHandler
{
    private readonly ConsentGate _gate;
    private readonly Func<DevicePolicy?> _policy;
    private readonly INotifier _notifier;
    private readonly IScreenCapture? _capture;
    private readonly Func<CapturedImage, DateTimeOffset, string?, CancellationToken, Task<string>> _upload;
    private readonly TimeProvider _time;
    private DateTimeOffset _lastCapture = DateTimeOffset.MinValue;

    public TimeSpan MinInterval { get; init; } = TimeSpan.FromSeconds(30);

    public ScreenshotCommandHandler(ConsentGate gate, Func<DevicePolicy?> policy, INotifier notifier, IScreenCapture? capture,
        Func<CapturedImage, DateTimeOffset, string?, CancellationToken, Task<string>> upload, TimeProvider? time = null)
    {
        _gate = gate;
        _policy = policy;
        _notifier = notifier;
        _capture = capture;
        _upload = upload;
        _time = time ?? TimeProvider.System;
    }

    public async Task<CommandResultRequest> HandleAsync(DeviceCommand command, CancellationToken ct)
    {
        if (!_gate.IsScopeGranted(ConsentScopes.Screenshots))
            return CommandDispatcher.Fail("Refused: the device user has not consented to SCREENSHOTS.");
        if (_policy() is not { ScreenshotOnDemand: true })
            return CommandDispatcher.Fail("Refused: screenshotOnDemand is disabled in the device policy.");
        if (_capture == null)
            return CommandDispatcher.Fail("Screen capture is not available in this session.");
        var now = _time.GetUtcNow();
        if (now - _lastCapture < MinInterval)
            return CommandDispatcher.Fail("Refused: another screenshot was taken less than 30 s ago.");
        _lastCapture = now;

        await _notifier.ShowCaptureNoticeAsync(ct).ConfigureAwait(false);
        var image = await _capture.CaptureAsync(ct).ConfigureAwait(false);
        if (image.Bytes.Length > 8 * 1024 * 1024)
            return CommandDispatcher.Fail("Screenshot exceeds 8 MB; not uploaded.");
        var capturedAt = _time.GetUtcNow();
        var id = await _upload(image, capturedAt, command.Id, ct).ConfigureAwait(false);
        return CommandDispatcher.Ok("Screenshot captured with visible notice.", new JsonObject { ["screenshotId"] = id });
    }
}
