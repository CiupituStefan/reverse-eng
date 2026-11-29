namespace Custos.Agent.Core.Contract;

// Wire values from API_DOCUMENTATION.md section 2. Kept as string constants so the
// JSON is byte-for-byte what the contract says (no enum-converter surprises).

public static class Platforms
{
    public const string Windows = "WINDOWS";
}

public static class ConsentScopes
{
    public const string DeviceInfo = "DEVICE_INFO";
    public const string AppUsage = "APP_USAGE";
    public const string AppInventory = "APP_INVENTORY";
    public const string Location = "LOCATION";
    public const string WebHistory = "WEB_HISTORY";
    public const string Sessions = "SESSIONS";
    public const string Usb = "USB";
    public const string Print = "PRINT";
    public const string Files = "FILES";
    public const string Network = "NETWORK";
    public const string Screenshots = "SCREENSHOTS";
    public const string ParentalControls = "PARENTAL_CONTROLS";

    public static readonly IReadOnlyList<string> All = new[]
    {
        DeviceInfo, AppUsage, AppInventory, Location, WebHistory, Sessions,
        Usb, Print, Files, Network, Screenshots, ParentalControls,
    };

    /// <summary>Scopes this Windows agent can actually collect. LOCATION and WEB_HISTORY are not implemented.</summary>
    public static readonly IReadOnlyList<string> SupportedOnWindows = new[]
    {
        DeviceInfo, AppUsage, AppInventory, Sessions, Usb, Print, Files, Network, Screenshots, ParentalControls,
    };

    public static bool IsKnown(string scope) => All.Contains(scope);
}

public static class ActivityTypes
{
    public const string AppUsage = "APP_USAGE";
    public const string AppInstalled = "APP_INSTALLED";
    public const string AppRemoved = "APP_REMOVED";
    public const string Session = "SESSION";
    public const string Usb = "USB";
    public const string Print = "PRINT";
    public const string File = "FILE";
    public const string Network = "NETWORK";
    public const string WebVisit = "WEB_VISIT";
    public const string Battery = "BATTERY";
    public const string Geofence = "GEOFENCE";
    public const string PolicyViolation = "POLICY_VIOLATION";
    public const string Agent = "AGENT";
}

public static class CommandTypes
{
    public const string SyncNow = "SYNC_NOW";
    public const string LocateNow = "LOCATE_NOW";
    public const string CaptureScreenshot = "CAPTURE_SCREENSHOT";
    public const string RefreshPolicy = "REFRESH_POLICY";
    public const string ShowMessage = "SHOW_MESSAGE";
}

public static class CommandResultStatus
{
    public const string Succeeded = "SUCCEEDED";
    public const string Failed = "FAILED";
}

public static class PermissionStates
{
    public const string Granted = "GRANTED";
    public const string Denied = "DENIED";
    public const string NotRequested = "NOT_REQUESTED";
    public const string Restricted = "RESTRICTED";
    public const string Unavailable = "UNAVAILABLE";
}

public static class NetworkKinds
{
    public const string Wifi = "WIFI";
    public const string Cellular = "CELLULAR";
    public const string Ethernet = "ETHERNET";
    public const string Offline = "OFFLINE";
    public const string Unknown = "UNKNOWN";
}

public static class SessionKinds
{
    public const string Logon = "LOGON";
    public const string Logoff = "LOGOFF";
    public const string Lock = "LOCK";
    public const string Unlock = "UNLOCK";
    public const string Boot = "BOOT";
    public const string Shutdown = "SHUTDOWN";
}

public static class FileKinds
{
    public const string Created = "CREATED";
    public const string Changed = "CHANGED";
    public const string Deleted = "DELETED";
    public const string Renamed = "RENAMED";
}

public static class UsbKinds
{
    public const string Connected = "CONNECTED";
    public const string Disconnected = "DISCONNECTED";
}

public static class AgentKinds
{
    public const string Started = "STARTED";
    public const string Stopped = "STOPPED";
    public const string Updated = "UPDATED";
    public const string Error = "ERROR";
}

public static class ViolationRules
{
    public const string AppBlocked = "APP_BLOCKED";
    public const string LimitReached = "LIMIT_REACHED";
    public const string Downtime = "DOWNTIME";
}
