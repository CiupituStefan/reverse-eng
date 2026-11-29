using System.Text.RegularExpressions;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Core.Files;

public sealed record FileEventCandidate(string Kind, string Path, string? OldPath, string WatchedRoot, DateTimeOffset At);

/// <summary>
/// Gatekeeper for FILE events. Only paths strictly inside one of the admin-authorised
/// <c>policy.watchedFolders</c> pass; everything else is discarded even if a watcher reports it.
/// Works on Windows path strings independently of the host OS (so it is testable on Linux).
/// Also debounces bursts (editors fire CHANGED several times per save), ignores Office/temporary
/// lock files and caps the rate.
/// </summary>
public sealed partial class FileEventFilter
{
    private readonly List<string> _roots;               // normalised, no trailing separator
    private readonly Dictionary<string, DateTimeOffset> _recent = new(StringComparer.OrdinalIgnoreCase);
    private DateTimeOffset _windowStart;
    private int _windowCount;

    public TimeSpan Debounce { get; }
    public int MaxEventsPerMinute { get; }
    public long DroppedRateLimited { get; private set; }
    public IReadOnlyList<string> Roots => _roots;
    public IReadOnlyList<(string Root, string Reason)> RejectedRoots { get; }

    public FileEventFilter(IEnumerable<string> watchedFolders, TimeSpan? debounce = null, int maxEventsPerMinute = 300)
    {
        Debounce = debounce ?? TimeSpan.FromSeconds(2);
        MaxEventsPerMinute = maxEventsPerMinute;
        var rejected = new List<(string, string)>();
        _roots = new List<string>();
        foreach (var raw in watchedFolders)
        {
            if (!IsAcceptableRoot(raw, out var reason)) { rejected.Add((raw, reason)); continue; }
            var n = Normalize(raw);
            if (!_roots.Contains(n, StringComparer.OrdinalIgnoreCase)) _roots.Add(n);
        }
        RejectedRoots = rejected;
    }

    [GeneratedRegex(@"^[A-Za-z]:\\[^\\]+", RegexOptions.CultureInvariant)]
    private static partial Regex DrivePathRegex();

    [GeneratedRegex(@"^\\\\[^\\]+\\[^\\]+\\[^\\]+", RegexOptions.CultureInvariant)]
    private static partial Regex UncSubfolderRegex();

    /// <summary>
    /// A root must be an absolute folder below a drive root ("C:\Users\Ana\Documents") or a sub-folder of a UNC
    /// share. Whole drives ("C:\"), relative paths and paths containing ".." are refused so a policy can never
    /// turn into whole-disk monitoring.
    /// </summary>
    public static bool IsAcceptableRoot(string? root, out string reason)
    {
        reason = "";
        if (string.IsNullOrWhiteSpace(root)) { reason = "empty"; return false; }
        var n = Normalize(root);
        if (n.Split('\\').Any(seg => seg == "..")) { reason = "contains '..'"; return false; }
        if (DrivePathRegex().IsMatch(n) || UncSubfolderRegex().IsMatch(n)) return true;
        reason = n.Length <= 3 && n.Length >= 2 && n[1] == ':' ? "whole drive not allowed" : "not an absolute folder path";
        return false;
    }

    public static string Normalize(string path)
    {
        var p = path.Trim().Replace('/', '\\');
        while (p.Length > 3 && p.EndsWith('\\')) p = p[..^1];
        return p;
    }

    /// <summary>Returns the watched root containing <paramref name="path"/> (separator-aware), or null.</summary>
    public string? FindRoot(string path)
    {
        var p = Normalize(path);
        foreach (var r in _roots)
        {
            if (p.Length > r.Length + 1 && p.StartsWith(r, StringComparison.OrdinalIgnoreCase) && p[r.Length] == '\\')
                return r;
        }
        return null;
    }

    public static bool IsIgnoredName(string path)
    {
        var name = path[(path.LastIndexOf('\\') + 1)..];
        return name.StartsWith("~$", StringComparison.Ordinal)
            || name.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)
            || name.EndsWith(".crdownload", StringComparison.OrdinalIgnoreCase)
            || name.EndsWith(".partial", StringComparison.OrdinalIgnoreCase);
    }

    public FileEventCandidate? Process(RawFileEvent e)
    {
        var path = Normalize(e.FullPath);
        var oldPath = e.OldFullPath is null ? null : Normalize(e.OldFullPath);
        var kind = e.Kind;
        var root = FindRoot(path);
        string? oldRoot = oldPath is null ? null : FindRoot(oldPath);

        if (kind == FileKinds.Renamed)
        {
            if (root == null && oldRoot == null) return null;
            if (root == null) { kind = FileKinds.Deleted; path = oldPath!; root = oldRoot; oldPath = null; } // moved out
            else if (oldRoot == null) { kind = FileKinds.Created; oldPath = null; }                          // moved in
        }
        else
        {
            oldPath = null;
        }
        if (root == null) return null;
        if (IsIgnoredName(path)) return null;

        // Debounce: identical (kind,path) within window, or CHANGED right after CREATED.
        if (_recent.TryGetValue(kind + "|" + path, out var last) && e.At - last < Debounce) return null;
        if (kind == FileKinds.Changed && _recent.TryGetValue(FileKinds.Created + "|" + path, out var created) && e.At - created < Debounce)
            return null;
        _recent[kind + "|" + path] = e.At;
        if (_recent.Count > 2000)
        {
            foreach (var k in _recent.Where(kv => e.At - kv.Value > Debounce * 5).Select(kv => kv.Key).ToList()) _recent.Remove(k);
        }

        // Rate cap per rolling minute (e.g. unzipping 10 000 files).
        if (e.At - _windowStart >= TimeSpan.FromMinutes(1)) { _windowStart = e.At; _windowCount = 0; }
        if (++_windowCount > MaxEventsPerMinute) { DroppedRateLimited++; return null; }

        return new FileEventCandidate(kind, path, oldPath, root, e.At);
    }
}
