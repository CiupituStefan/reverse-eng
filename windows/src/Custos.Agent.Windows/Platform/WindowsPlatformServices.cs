using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Network;
using Custos.Agent.Core.Platform;
using Microsoft.Win32;

namespace Custos.Agent.Windows.Platform;

/// <summary>TCP connection table via iphlpapi!GetExtendedTcpTable (IPv4 + IPv6), owner PID -> process name. Metadata only.</summary>
public sealed class IpHelperNetworkConnectionProvider : INetworkConnectionProvider
{
    private readonly Dictionary<int, (string? Name, DateTime At)> _names = new();

    public IReadOnlyList<ConnectionInfo> GetConnections()
    {
        var list = new List<ConnectionInfo>();
        foreach (var (af, parse) in new (int, Func<byte[], List<(string, int, string, int, string, int)>>)[]
                 { (NativeMethods.AF_INET, b => TcpTableParser.ParseV4(b)), (NativeMethods.AF_INET6, b => TcpTableParser.ParseV6(b)) })
        {
            var buf = Read(af);
            if (buf == null) continue;
            foreach (var (local, lport, remote, rport, state, pid) in parse(buf))
                list.Add(new ConnectionInfo("TCP", local, lport, remote, rport, state, pid, ProcessName(pid)));
        }
        return list;
    }

    private static byte[]? Read(int af)
    {
        int size = 0;
        NativeMethods.GetExtendedTcpTable(IntPtr.Zero, ref size, false, af, NativeMethods.TCP_TABLE_OWNER_PID_ALL, 0);
        for (int attempt = 0; attempt < 5; attempt++)
        {
            size += 4096;
            var ptr = Marshal.AllocHGlobal(size);
            try
            {
                var rc = NativeMethods.GetExtendedTcpTable(ptr, ref size, false, af, NativeMethods.TCP_TABLE_OWNER_PID_ALL, 0);
                if (rc == 0)
                {
                    var bytes = new byte[size];
                    Marshal.Copy(ptr, bytes, 0, size);
                    return bytes;
                }
                if (rc != NativeMethods.ERROR_INSUFFICIENT_BUFFER) return null;
            }
            finally { Marshal.FreeHGlobal(ptr); }
        }
        return null;
    }

    private string? ProcessName(int pid)
    {
        if (pid == 0) return "System Idle Process";
        if (pid == 4) return "System";
        var now = DateTime.UtcNow;
        if (_names.TryGetValue(pid, out var c) && now - c.At < TimeSpan.FromMinutes(2)) return c.Name;
        string? name = null;
        var path = NativeMethods.GetProcessImagePath((uint)pid);
        if (path != null) name = Path.GetFileName(path).ToLowerInvariant();
        else
        {
            try { using var p = Process.GetProcessById(pid); name = (p.ProcessName + ".exe").ToLowerInvariant(); }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
        }
        if (_names.Count > 2000) _names.Clear();
        _names[pid] = (name, now);
        return name;
    }
}

/// <summary>FileSystemWatcher on exactly one admin-authorised root. Reports names/paths only; never opens files.</summary>
public sealed class FileSystemWatcherFactory : IFileWatcherFactory
{
    public IFileWatcher Watch(string root) => new Watcher(root);

    private sealed class Watcher : IFileWatcher
    {
        private readonly FileSystemWatcher _fsw;
        public event Action<RawFileEvent>? Event;
        public event Action<string>? Error;

        public Watcher(string root)
        {
            if (!Directory.Exists(root)) throw new DirectoryNotFoundException("Watched folder does not exist.");
            _fsw = new FileSystemWatcher(root)
            {
                IncludeSubdirectories = true,
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.LastWrite,
                InternalBufferSize = 64 * 1024,
            };
            _fsw.Created += (_, e) => Raise(FileKinds.Created, e.FullPath, null);
            _fsw.Changed += (_, e) => Raise(FileKinds.Changed, e.FullPath, null);
            _fsw.Deleted += (_, e) => Raise(FileKinds.Deleted, e.FullPath, null);
            _fsw.Renamed += (_, e) => Raise(FileKinds.Renamed, e.FullPath, e.OldFullPath);
            _fsw.Error += (_, e) => Error?.Invoke(e.GetException() is InternalBufferOverflowException
                ? "Too many file changes at once; some events were lost." : e.GetException().Message);
            _fsw.EnableRaisingEvents = true;
        }

        private void Raise(string kind, string path, string? old) => Event?.Invoke(new RawFileEvent(kind, path, old, DateTimeOffset.UtcNow));

        public void Dispose()
        {
            _fsw.EnableRaisingEvents = false;
            _fsw.Dispose();
        }
    }
}

/// <summary>Full virtual-desktop capture via GDI (Graphics.CopyFromScreen), JPEG-encoded to stay under 8 MB.</summary>
public sealed class GdiScreenCapture : IScreenCapture
{
    public Task<CapturedImage> CaptureAsync(CancellationToken ct) => Task.Run(() =>
    {
        var bounds = System.Windows.Forms.SystemInformation.VirtualScreen;
        using var bmp = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(bmp))
            g.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, bounds.Size, CopyPixelOperation.SourceCopy);
        foreach (var quality in new long[] { 80, 60, 40 })
        {
            var bytes = Encode(bmp, quality);
            if (bytes.Length <= 8 * 1024 * 1024) return new CapturedImage(bytes, "image/jpeg");
        }
        using var half = new Bitmap(bmp, bmp.Width / 2, bmp.Height / 2);
        return new CapturedImage(Encode(half, 60), "image/jpeg");
    }, ct);

    private static byte[] Encode(Bitmap bmp, long quality)
    {
        var codec = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
        using var ps = new EncoderParameters(1);
        ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
        using var ms = new MemoryStream();
        bmp.Save(ms, codec, ps);
        return ms.ToArray();
    }
}

/// <summary>Device token protected with DPAPI (CurrentUser scope) in %LOCALAPPDATA%\Custos\Agent\secrets.</summary>
public sealed class DpapiSecretStore : ISecretStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Custos.Agent.v1");
    private readonly string _dir;

    public DpapiSecretStore(string dir)
    {
        _dir = dir;
        Directory.CreateDirectory(dir);
    }

    private string PathFor(string key) => Path.Combine(_dir, key + ".bin");

    public string? Get(string key)
    {
        try
        {
            var p = PathFor(key);
            if (!File.Exists(p)) return null;
            return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(p), Entropy, DataProtectionScope.CurrentUser));
        }
        catch (CryptographicException) { return null; }
        catch (IOException) { return null; }
    }

    public void Set(string key, string value)
        => File.WriteAllBytes(PathFor(key), ProtectedData.Protect(Encoding.UTF8.GetBytes(value), Entropy, DataProtectionScope.CurrentUser));

    public void Delete(string key)
    {
        var p = PathFor(key);
        if (!File.Exists(p)) return;
        // Overwrite before delete (best effort; SSDs may keep copies — the blob is DPAPI-encrypted anyway).
        try { File.WriteAllBytes(p, new byte[new FileInfo(p).Length]); } catch (IOException) { }
        File.Delete(p);
    }
}

public sealed class WindowsDeviceInfoProvider : IDeviceInfoProvider
{
    private readonly Lazy<string> _model = new(ReadModel);
    private readonly Lazy<string> _os = new(ReadOs);

    public string DeviceName => Environment.MachineName;
    public string Model => _model.Value;
    public string OsVersion => _os.Value;

    public string? RawHardwareId
    {
        get
        {
            try
            {
                using var k = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64).OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
                return k?.GetValue("MachineGuid") as string;
            }
            catch (Exception) { return null; }
        }
    }

    public BatteryInfo? GetBattery()
    {
        var ps = System.Windows.Forms.SystemInformation.PowerStatus;
        if (ps.BatteryChargeStatus.HasFlag(System.Windows.Forms.BatteryChargeStatus.NoSystemBattery)) return null;
        if (ps.BatteryLifePercent is < 0 or > 1) return null;
        return new BatteryInfo(Math.Round(ps.BatteryLifePercent, 2), ps.PowerLineStatus == System.Windows.Forms.PowerLineStatus.Online);
    }

    public string GetNetworkKind()
    {
        if (!NetworkInterface.GetIsNetworkAvailable()) return NetworkKinds.Offline;
        var up = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback
                        && n.NetworkInterfaceType != NetworkInterfaceType.Tunnel
                        && n.GetIPProperties().GatewayAddresses.Count > 0)
            .ToList();
        if (up.Any(n => n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211)) return NetworkKinds.Wifi;
        if (up.Any(n => n.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet or NetworkInterfaceType.FastEthernetT))
            return NetworkKinds.Ethernet;
        if (up.Any(n => n.NetworkInterfaceType is NetworkInterfaceType.Wwanpp or NetworkInterfaceType.Wwanpp2)) return NetworkKinds.Cellular;
        return up.Count == 0 ? NetworkKinds.Offline : NetworkKinds.Unknown;
    }

    private static string ReadModel()
    {
        try
        {
            using var s = new System.Management.ManagementObjectSearcher("SELECT Manufacturer, Model FROM Win32_ComputerSystem");
            foreach (System.Management.ManagementObject o in s.Get())
                return $"{o["Manufacturer"]} {o["Model"]}".Trim();
        }
        catch (Exception) { }
        return "Windows PC";
    }

    private static string ReadOs()
    {
        try
        {
            using var k = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64).OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
            var product = k?.GetValue("ProductName") as string ?? "Windows";
            var display = k?.GetValue("DisplayVersion") as string;
            var build = k?.GetValue("CurrentBuild") as string ?? Environment.OSVersion.Version.Build.ToString();
            var ubr = k?.GetValue("UBR");
            if (int.TryParse(build, out var b) && b >= 22000) product = product.Replace("Windows 10", "Windows 11");
            return $"{product}{(display != null ? " " + display : "")} (build {build}{(ubr != null ? "." + ubr : "")})";
        }
        catch (Exception) { return RuntimeInformation.OSDescription; }
    }
}

/// <summary>Installed applications from the standard Uninstall registry keys (HKLM 64/32-bit and HKCU).</summary>
public sealed class RegistryInstalledAppsProvider : IInstalledAppsProvider
{
    private const string Uninstall = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";

    public IReadOnlyList<ApplicationEntry> GetInstalledApplications()
    {
        var result = new Dictionary<string, ApplicationEntry>(StringComparer.OrdinalIgnoreCase);
        foreach (var (hive, view) in new[] { (RegistryHive.LocalMachine, RegistryView.Registry64), (RegistryHive.LocalMachine, RegistryView.Registry32),
                                             (RegistryHive.CurrentUser, RegistryView.Default) })
        {
            try
            {
                using var root = RegistryKey.OpenBaseKey(hive, view).OpenSubKey(Uninstall);
                if (root == null) continue;
                foreach (var name in root.GetSubKeyNames())
                {
                    using var k = root.OpenSubKey(name);
                    if (k?.GetValue("DisplayName") is not string display || string.IsNullOrWhiteSpace(display)) continue;
                    if (k.GetValue("ParentKeyName") != null) continue; // updates/patches
                    if (k.GetValue("ReleaseType") is string rt && rt.Contains("Update", StringComparison.OrdinalIgnoreCase)) continue;
                    var isSystem = k.GetValue("SystemComponent") is int sc && sc == 1;
                    var pkg = name.Length > 200 ? name[..200] : name;
                    result.TryAdd(pkg, new ApplicationEntry(pkg, display.Trim(), k.GetValue("DisplayVersion") as string, isSystem));
                }
            }
            catch (System.Security.SecurityException) { }
            catch (UnauthorizedAccessException) { }
        }
        return result.Values.OrderBy(a => a.AppName, StringComparer.OrdinalIgnoreCase).Take(2000).ToList();
    }
}
