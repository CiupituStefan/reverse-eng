using System.Globalization;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Core.Policy;

public sealed record Violation(string Rule, string? PackageName, string Detail, string UserMessage);

/// <summary>
/// PARENTAL_CONTROLS on Windows is WARN-ONLY: the agent detects blocked apps, exceeded daily limits and
/// downtime, shows a visible notice to the user and reports a POLICY_VIOLATION event. It never kills
/// or hides processes. On Windows, <c>packageName</c> is the lower-case executable name (e.g. "chrome.exe").
/// </summary>
public sealed class ParentalPolicyEvaluator
{
    private DevicePolicy _policy = new();
    private TimeZoneInfo _tz = TimeZoneInfo.Local;
    private readonly Dictionary<string, double> _usageSecToday = new(StringComparer.OrdinalIgnoreCase);
    private DateOnly _usageDay;
    private readonly Dictionary<string, DateTimeOffset> _blockedReported = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> _limitReported = new(StringComparer.OrdinalIgnoreCase);
    private string? _downtimeReportedWindow;

    public TimeSpan BlockedReportInterval { get; init; } = TimeSpan.FromMinutes(10);

    public void UpdatePolicy(DevicePolicy policy)
    {
        _policy = policy;
        _tz = ResolveTimeZone(policy.Downtime?.Timezone);
    }

    public static TimeZoneInfo ResolveTimeZone(string? id)
    {
        if (string.IsNullOrWhiteSpace(id)) return TimeZoneInfo.Local;
        try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
        catch (TimeZoneNotFoundException) { }
        catch (InvalidTimeZoneException) { }
        if (TimeZoneInfo.TryConvertIanaIdToWindowsId(id, out var win))
        {
            try { return TimeZoneInfo.FindSystemTimeZoneById(win); } catch (TimeZoneNotFoundException) { }
        }
        return TimeZoneInfo.Local;
    }

    public double UsageTodaySec(string packageName) => _usageSecToday.TryGetValue(packageName, out var s) ? s : 0;

    /// <param name="elapsed">Foreground time attributed to this sample (normally the sampling interval).</param>
    public IReadOnlyList<Violation> OnSample(ForegroundApp app, DateTimeOffset now, TimeSpan elapsed)
    {
        var result = new List<Violation>();
        var local = TimeZoneInfo.ConvertTime(now, _tz);
        var today = DateOnly.FromDateTime(local.DateTime);
        if (today != _usageDay)
        {
            _usageDay = today;
            _usageSecToday.Clear();
            _limitReported.Clear();
        }
        var pkg = app.PackageName;
        _usageSecToday[pkg] = UsageTodaySec(pkg) + Math.Max(0, elapsed.TotalSeconds);

        if (_policy.BlockedApps.Contains(pkg, StringComparer.OrdinalIgnoreCase))
        {
            if (!_blockedReported.TryGetValue(pkg, out var last) || now - last >= BlockedReportInterval)
            {
                _blockedReported[pkg] = now;
                result.Add(new Violation(ViolationRules.AppBlocked, pkg, "Blocked application in foreground",
                    $"Aplicația „{app.AppName}” este blocată de administrator."));
            }
        }

        var limit = _policy.AppLimits.FirstOrDefault(l => string.Equals(l.PackageName, pkg, StringComparison.OrdinalIgnoreCase));
        if (limit != null && UsageTodaySec(pkg) >= limit.DailyMinutes * 60 && _limitReported.Add(pkg))
        {
            result.Add(new Violation(ViolationRules.LimitReached, pkg, $"Daily limit {limit.DailyMinutes} min reached",
                $"Ai atins limita zilnică de {limit.DailyMinutes} minute pentru „{app.AppName}”."));
        }

        if (_policy.Downtime is { Enabled: true } dt && TryWindow(dt, local, out var windowId) && windowId != _downtimeReportedWindow)
        {
            _downtimeReportedWindow = windowId;
            result.Add(new Violation(ViolationRules.Downtime, pkg, $"Device used during downtime {dt.Start}-{dt.End}",
                $"Este perioada de pauză stabilită ({dt.Start}–{dt.End})."));
        }
        return result;
    }

    /// <summary>True if <paramref name="local"/> is inside the downtime window; windowId identifies the window instance (its start date).</summary>
    public static bool TryWindow(Downtime dt, DateTimeOffset local, out string windowId)
    {
        windowId = "";
        if (!TimeOnly.TryParseExact(dt.Start, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var start) ||
            !TimeOnly.TryParseExact(dt.End, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var end) ||
            start == end)
            return false;
        var t = TimeOnly.FromDateTime(local.DateTime);
        var date = DateOnly.FromDateTime(local.DateTime);
        bool inside;
        if (start < end) inside = t >= start && t < end;
        else
        {
            inside = t >= start || t < end;
            if (inside && t < end) date = date.AddDays(-1); // after midnight belongs to yesterday's window
        }
        if (inside) windowId = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return inside;
    }
}
