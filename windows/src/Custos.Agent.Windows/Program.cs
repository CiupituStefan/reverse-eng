using System.Windows.Forms;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Platform;
using Custos.Agent.Core.Runtime;
using Custos.Agent.Windows.Platform;
using Custos.Agent.Windows.UI;

namespace Custos.Agent.Windows;

/// <summary>
/// Command line:
///   (none)                normal start (opens enrolment if not enrolled)
///   --background          started by the HKCU/HKLM "Run" value at logon (tray only)
///   --quit                ask the running instance to exit (used by the uninstaller)
///   --uninstall-cleanup   best-effort DELETE /device, then wipe local data (used by the uninstaller)
/// </summary>
internal static class Program
{
    private const string MutexName = @"Local\Custos.Agent.SingleInstance";
    private const string ShowEventName = @"Local\Custos.Agent.Show";
    private const string QuitEventName = @"Local\Custos.Agent.Quit";

    public static string DataDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Custos", "Agent");

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Contains("--quit")) return SignalQuit();
        if (args.Contains("--uninstall-cleanup")) return UninstallCleanup();

        using var mutex = new Mutex(true, MutexName, out var first);
        if (!first)
        {
            try { EventWaitHandle.OpenExisting(ShowEventName).Set(); } catch (WaitHandleCannotBeOpenedException) { }
            return 0;
        }

        ApplicationConfiguration.Initialize();
        Directory.CreateDirectory(DataDir);
        var log = new RingBufferLog(500, Path.Combine(DataDir, "agent.log"));
        var startedAtLogon = args.Contains("--background");

        using var showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
        using var quitEvent = new EventWaitHandle(false, EventResetMode.ManualReset, QuitEventName);

        var ctx = new TrayApplicationContext(tray => CreateRuntime(tray, log, startedAtLogon), log, DataDir, startedAtLogon);
        var watcher = new Thread(() =>
        {
            var handles = new WaitHandle[] { showEvent, quitEvent };
            while (true)
            {
                var i = WaitHandle.WaitAny(handles);
                if (i == 0) ctx.UiMarshal.BeginInvoke(ctx.ShowMain);
                else { ctx.UiMarshal.BeginInvoke(ctx.ExitThread); return; }
            }
        }) { IsBackground = true, Name = "custos-ipc" };
        watcher.Start();

        Application.Run(ctx);
        return 0;
    }

    private static AgentRuntime CreateRuntime(TrayApplicationContext tray, IAgentLog log, bool startedAtLogon)
    {
        var printLogEnabled = PrintServiceLogSource.IsLogEnabled();
        IPrintEventSource print = printLogEnabled ? new PrintServiceLogSource() : new WmiPrintEventSource();
        var platform = new AgentPlatform
        {
            Secrets = new DpapiSecretStore(Path.Combine(DataDir, "secrets")),
            Notifier = new TrayNotifier(tray.Icon, tray.UiMarshal),
            DeviceInfo = new WindowsDeviceInfoProvider(),
            Foreground = new Win32ForegroundWindowProvider(),
            Sessions = new WindowsSessionEventSource(),
            Usb = new WmiUsbEventSource(),
            Print = print,
            Network = new IpHelperNetworkConnectionProvider(),
            Files = new FileSystemWatcherFactory(),
            Screen = new GdiScreenCapture(),
            Apps = new RegistryInstalledAppsProvider(),
            ExtraPermissions = () => new[]
            {
                new PermissionStatus("PRINT_SERVICE_OPERATIONAL_LOG", printLogEnabled ? PermissionStates.Granted : PermissionStates.Restricted),
            },
        };
        log.Info($"Print source: {(printLogEnabled ? "PrintService/Operational log" : "WMI Win32_PrintJob")}");
        return new AgentRuntime(new AgentRuntimeOptions
        {
            DataDirectory = DataDir,
            StartedAtLogon = startedAtLogon,
            UserName = Environment.UserName,
        }, platform, log);
    }

    private static int SignalQuit()
    {
        try { EventWaitHandle.OpenExisting(QuitEventName).Set(); }
        catch (WaitHandleCannotBeOpenedException) { return 0; }
        // Wait for the running instance to release its mutex (max 15 s).
        for (int i = 0; i < 30; i++)
        {
            try
            {
                using var m = Mutex.OpenExisting(MutexName);
            }
            catch (WaitHandleCannotBeOpenedException) { return 0; }
            Thread.Sleep(500);
        }
        return 1;
    }

    private static int UninstallCleanup()
    {
        try
        {
            var log = new RingBufferLog();
            var rt = new AgentRuntime(new AgentRuntimeOptions { DataDirectory = DataDir }, new AgentPlatform
            {
                Secrets = new DpapiSecretStore(Path.Combine(DataDir, "secrets")),
                Notifier = new SilentNotifier(),
                DeviceInfo = new WindowsDeviceInfoProvider(),
            }, log);
            if (rt.Status == AgentStatus.Active)
                rt.DisconnectAsync(new CancellationTokenSource(TimeSpan.FromSeconds(15)).Token).GetAwaiter().GetResult();
            rt.DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
        catch (Exception) { /* uninstall must never fail because the server is unreachable */ }
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(DataDir, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        return 0;
    }

    private sealed class SilentNotifier : INotifier
    {
        public Task ShowCaptureNoticeAsync(CancellationToken ct) => Task.FromException(new InvalidOperationException("No UI during uninstall."));
        public void ShowMessage(string title, string body) { }
    }
}
