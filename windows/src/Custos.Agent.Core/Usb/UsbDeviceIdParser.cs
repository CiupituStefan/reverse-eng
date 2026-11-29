using System.Text.RegularExpressions;

namespace Custos.Agent.Core.Usb;

public sealed record UsbIds(string? VendorId, string? ProductId, string? Serial, bool IsInterface);

/// <summary>
/// Parses Windows PnP device instance IDs such as
/// <c>USB\VID_0781&amp;PID_5581\4C530001230724117465</c> (serial present) or
/// <c>USB\VID_046D&amp;PID_C52B\5&amp;2A3B4C&amp;0&amp;1</c> (no serial: Windows-generated instance id contains '&amp;').
/// Interface children (<c>&amp;MI_xx</c>) are flagged so one physical device yields one event.
/// </summary>
public static partial class UsbDeviceIdParser
{
    [GeneratedRegex(@"VID_([0-9A-Fa-f]{4})", RegexOptions.CultureInvariant)]
    private static partial Regex Vid();

    [GeneratedRegex(@"PID_([0-9A-Fa-f]{4})", RegexOptions.CultureInvariant)]
    private static partial Regex Pid();

    public static bool IsUsbDevice(string? pnpDeviceId)
        => pnpDeviceId != null && pnpDeviceId.StartsWith(@"USB\", StringComparison.OrdinalIgnoreCase);

    public static UsbIds Parse(string pnpDeviceId)
    {
        var parts = pnpDeviceId.Split('\\');
        var hw = parts.Length > 1 ? parts[1] : "";
        var vid = Vid().Match(hw) is { Success: true } v ? v.Groups[1].Value.ToUpperInvariant() : null;
        var pid = Pid().Match(hw) is { Success: true } p ? p.Groups[1].Value.ToUpperInvariant() : null;
        var instance = parts.Length > 2 ? parts[2] : null;
        var serial = !string.IsNullOrEmpty(instance) && !instance.Contains('&') ? instance : null;
        var isInterface = hw.Contains("&MI_", StringComparison.OrdinalIgnoreCase);
        return new UsbIds(vid, pid, serial, isInterface);
    }

    /// <summary>True for a physical USB device worth reporting (has VID/PID, not a per-interface child, not a root hub).</summary>
    public static bool ShouldReport(string? pnpDeviceId)
    {
        if (!IsUsbDevice(pnpDeviceId)) return false;
        var ids = Parse(pnpDeviceId!);
        return ids.VendorId != null && ids.ProductId != null && !ids.IsInterface;
    }
}
