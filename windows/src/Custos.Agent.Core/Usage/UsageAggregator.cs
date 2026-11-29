using Custos.Agent.Core.Platform;

namespace Custos.Agent.Core.Usage;

public sealed record UsageSegment(string PackageName, string AppName, DateTimeOffset Start, DateTimeOffset End)
{
    public int DurationSec => (int)Math.Round((End - Start).TotalSeconds);
}

/// <summary>
/// Turns periodic foreground samples into APP_USAGE segments.
/// - A segment closes when the foreground app changes, when the user goes idle / locks (sample = null),
///   or when samples stop arriving for longer than <see cref="MaxGap"/> (sleep, agent paused).
/// - Long segments are cut every <see cref="MaxSegment"/> so the dashboard stays fresh,
///   and at UTC midnight so per-day totals are exact.
/// - Segments shorter than <see cref="MinSegment"/> are discarded (alt-tab noise).
/// Not thread-safe; call from one timer.
/// </summary>
public sealed class UsageAggregator
{
    private ForegroundApp? _app;
    private DateTimeOffset _start;
    private DateTimeOffset _lastSeen;

    public TimeSpan MaxGap { get; }
    public TimeSpan MaxSegment { get; }
    public TimeSpan MinSegment { get; }

    public UsageAggregator(TimeSpan? maxGap = null, TimeSpan? maxSegment = null, TimeSpan? minSegment = null)
    {
        MaxGap = maxGap ?? TimeSpan.FromSeconds(30);
        MaxSegment = maxSegment ?? TimeSpan.FromMinutes(15);
        MinSegment = minSegment ?? TimeSpan.FromSeconds(2);
    }

    public ForegroundApp? Current => _app;

    public IReadOnlyList<UsageSegment> AddSample(ForegroundApp? app, DateTimeOffset at)
    {
        var output = new List<UsageSegment>();

        if (_app != null && at - _lastSeen > MaxGap)
        {
            Emit(output, _app, _start, _lastSeen);
            _app = null;
        }

        if (app == null)
        {
            if (_app != null) Emit(output, _app, _start, at);
            _app = null;
            return output;
        }

        if (_app == null)
        {
            Begin(app, at);
            return output;
        }

        if (!SameApp(_app, app))
        {
            Emit(output, _app, _start, at);
            Begin(app, at);
            return output;
        }

        // Same app continues.
        var midnight = new DateTimeOffset(_start.UtcDateTime.Date.AddDays(1), TimeSpan.Zero);
        if (at >= midnight)
        {
            Emit(output, _app, _start, midnight);
            _start = midnight;
        }
        if (at - _start >= MaxSegment)
        {
            Emit(output, _app, _start, at);
            _start = at;
        }
        _lastSeen = at;
        return output;
    }

    /// <summary>Closes the open segment (agent stopping, consent withdrawn).</summary>
    public IReadOnlyList<UsageSegment> Flush(DateTimeOffset at)
    {
        var output = new List<UsageSegment>();
        if (_app != null)
        {
            var end = at - _lastSeen > MaxGap ? _lastSeen : at;
            Emit(output, _app, _start, end);
        }
        _app = null;
        return output;
    }

    private void Begin(ForegroundApp app, DateTimeOffset at)
    {
        _app = app;
        _start = at;
        _lastSeen = at;
    }

    private void Emit(List<UsageSegment> output, ForegroundApp app, DateTimeOffset start, DateTimeOffset end)
    {
        if (end - start >= MinSegment)
            output.Add(new UsageSegment(app.PackageName, app.AppName, start, end));
    }

    private static bool SameApp(ForegroundApp a, ForegroundApp b)
        => string.Equals(a.PackageName, b.PackageName, StringComparison.OrdinalIgnoreCase);
}
