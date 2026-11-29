using System.Text.Json.Nodes;

namespace Custos.Agent.Core.Contract;

/// <summary>
/// Builders for the <c>data</c> object of each ActivityType (API doc 3.4). The server rejects
/// unknown fields, so these are the ONLY way collectors construct event data. Optional
/// fields that are null are omitted entirely.
/// </summary>
public static class EventData
{
    public static JsonObject AppUsage(string packageName, string appName, int durationSec)
        => Obj(("packageName", packageName), ("appName", appName), ("durationSec", Math.Max(0, durationSec)));

    public static JsonObject AppInventoryChange(string packageName, string? appName, string? version)
        => Obj(("packageName", packageName), ("appName", appName), ("version", version));

    public static JsonObject Session(string kind, string? userName)
        => Obj(("kind", kind), ("userName", userName));

    public static JsonObject Usb(string kind, string deviceName, string? vendorId, string? productId, string? serial)
        => Obj(("kind", kind), ("deviceName", deviceName), ("vendorId", vendorId), ("productId", productId), ("serial", serial));

    public static JsonObject Print(string printerName, string? documentName, int? pages, string? userName)
        => Obj(("printerName", printerName), ("documentName", documentName), ("pages", pages), ("userName", userName));

    public static JsonObject File(string kind, string path, string? oldPath, string watchedRoot)
        => Obj(("kind", kind), ("path", path), ("oldPath", oldPath), ("watchedRoot", watchedRoot));

    public static JsonObject Network(string? processName, string protocol, string remoteAddress, int remotePort, int? localPort, string? state)
        => Obj(("processName", processName), ("protocol", protocol), ("remoteAddress", remoteAddress),
               ("remotePort", remotePort), ("localPort", localPort), ("state", state));

    public static JsonObject Battery(double level, bool charging)
        => Obj(("level", Math.Clamp(level, 0, 1)), ("charging", charging));

    public static JsonObject PolicyViolation(string rule, string? packageName, string? detail)
        => Obj(("rule", rule), ("packageName", packageName), ("detail", detail));

    public static JsonObject Agent(string kind, string? message)
        => Obj(("kind", kind), ("message", message));

    private static JsonObject Obj(params (string Key, object? Value)[] fields)
    {
        var o = new JsonObject();
        foreach (var (key, value) in fields)
        {
            switch (value)
            {
                case null: break;
                case string s: o[key] = s; break;
                case int i: o[key] = i; break;
                case double d: o[key] = d; break;
                case bool b: o[key] = b; break;
                default: throw new ArgumentException($"Unsupported value type for {key}");
            }
        }
        return o;
    }
}
