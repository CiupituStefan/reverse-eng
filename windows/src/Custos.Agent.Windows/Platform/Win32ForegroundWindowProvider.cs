using System.Diagnostics;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Windows.Platform;

/// <summary>
/// Polls GetForegroundWindow -> owning PID -> executable name + file description.
/// Deliberately does NOT read window titles (they can contain message subjects, document names, URLs).
/// Returns null while the user is idle (no input for <see cref="IdleThreshold"/>) or the lock screen is up.
/// </summary>
public sealed class Win32ForegroundWindowProvider : IForegroundWindowProvider
{
    private readonly Dictionary<uint, (ForegroundApp App, DateTime At)> _cache = new();
    public TimeSpan IdleThreshold { get; init; } = TimeSpan.FromMinutes(3);

    public ForegroundApp? GetForegroundApp()
    {
        if (IdleTime() > IdleThreshold) return null;
        var hwnd = NativeMethods.GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return null;
        NativeMethods.GetWindowThreadProcessId(hwnd, out var pid);
        if (pid == 0) return null;

        var app = Resolve(pid);
        if (app == null) return null;

        // UWP apps are hosted by ApplicationFrameHost; the real app owns a child window.
        if (app.PackageName == "applicationframehost.exe")
        {
            uint childPid = 0;
            NativeMethods.EnumChildWindows(hwnd, (child, _) =>
            {
                NativeMethods.GetWindowThreadProcessId(child, out var p);
                if (p != 0 && p != pid) { childPid = p; return false; }
                return true;
            }, IntPtr.Zero);
            if (childPid != 0) app = Resolve(childPid) ?? app;
        }

        if (app.PackageName is "lockapp.exe" or "logonui.exe") return null;
        return app;
    }

    private ForegroundApp? Resolve(uint pid)
    {
        var now = DateTime.UtcNow;
        if (_cache.TryGetValue(pid, out var c) && now - c.At < TimeSpan.FromMinutes(5)) return c.App;
        try
        {
            string? path = NativeMethods.GetProcessImagePath(pid);
            string exe;
            string name;
            if (path != null)
            {
                exe = Path.GetFileName(path).ToLowerInvariant();
                var vi = FileVersionInfo.GetVersionInfo(path);
                name = FirstNonEmpty(vi.FileDescription, vi.ProductName, Path.GetFileNameWithoutExtension(path))!;
            }
            else
            {
                using var p = Process.GetProcessById((int)pid);
                exe = (p.ProcessName + ".exe").ToLowerInvariant();
                name = p.ProcessName;
            }
            var app = new ForegroundApp(exe, name.Trim());
            if (_cache.Count > 500) _cache.Clear();
            _cache[pid] = (app, now);
            return app;
        }
        catch (ArgumentException) { return null; }        // process exited
        catch (InvalidOperationException) { return null; }
        catch (System.ComponentModel.Win32Exception) { return null; }
        catch (FileNotFoundException) { return null; }
    }

    private static string? FirstNonEmpty(params string?[] s) => s.FirstOrDefault(x => !string.IsNullOrWhiteSpace(x));

    public static TimeSpan IdleTime()
    {
        var lii = new NativeMethods.LASTINPUTINFO { cbSize = (uint)System.Runtime.InteropServices.Marshal.SizeOf<NativeMethods.LASTINPUTINFO>() };
        if (!NativeMethods.GetLastInputInfo(ref lii)) return TimeSpan.Zero;
        var ms = unchecked((uint)Environment.TickCount - lii.dwTime);
        return TimeSpan.FromMilliseconds(ms);
    }
}
