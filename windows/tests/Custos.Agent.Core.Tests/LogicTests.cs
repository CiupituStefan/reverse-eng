using System.Buffers.Binary;
using System.Net;
using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Files;
using Custos.Agent.Core.Network;
using Custos.Agent.Core.Platform;
using Custos.Agent.Core.Policy;
using Custos.Agent.Core.Queue;
using Custos.Agent.Core.Runtime;
using Custos.Agent.Core.Sessions;
using Custos.Agent.Core.Usage;
using Custos.Agent.Core.Usb;

namespace Custos.Agent.Core.Tests;

public class ConsentGateTests
{
    [Theory]
    [InlineData("APP_USAGE", "APP_USAGE")]
    [InlineData("APP_INSTALLED", "APP_INVENTORY")]
    [InlineData("APP_REMOVED", "APP_INVENTORY")]
    [InlineData("SESSION", "SESSIONS")]
    [InlineData("USB", "USB")]
    [InlineData("PRINT", "PRINT")]
    [InlineData("FILE", "FILES")]
    [InlineData("NETWORK", "NETWORK")]
    [InlineData("WEB_VISIT", "WEB_HISTORY")]
    [InlineData("BATTERY", "DEVICE_INFO")]
    [InlineData("AGENT", "DEVICE_INFO")]
    [InlineData("GEOFENCE", "LOCATION")]
    [InlineData("POLICY_VIOLATION", "PARENTAL_CONTROLS")]
    public void Map_matches_contract_table(string type, string scope) => Assert.Equal(scope, ConsentMap.RequiredScope(type));

    [Fact]
    public void Effective_is_intersection_of_server_and_local()
    {
        var g = new ConsentGate();
        g.Update(new[] { "DEVICE_INFO", "USB", "FILES" }, new[] { "DEVICE_INFO", "USB", "NETWORK" });
        Assert.True(g.IsAllowed("USB"));
        Assert.False(g.IsAllowed("FILE"));     // server yes, local no
        Assert.False(g.IsAllowed("NETWORK"));  // local yes, server no
        Assert.False(g.IsAllowed("UNKNOWN_TYPE"));
    }

    [Fact]
    public void Changed_fires_only_on_change()
    {
        var g = new ConsentGate();
        var n = 0;
        g.Changed += _ => n++;
        g.Update(new[] { "DEVICE_INFO" }, new[] { "DEVICE_INFO" });
        g.Update(new[] { "DEVICE_INFO" }, null);
        g.Update(null, new[] { "DEVICE_INFO", "USB" }); // server lacks USB -> effective unchanged
        Assert.Equal(1, n);
    }

    [Fact]
    public void EventSink_never_persists_non_consented_events()
    {
        using var dir = new TempDir();
        using var q = new OfflineEventQueue(Path.Combine(dir.Path, "q.db"));
        var g = new ConsentGate();
        g.Update(new[] { "DEVICE_INFO", "USB" }, new[] { "DEVICE_INFO", "USB" });
        var sink = new EventSink(q, g, NullLog.Instance);
        var now = DateTimeOffset.UtcNow;
        Assert.True(sink.Submit(ActivityTypes.Usb, now, null, EventData.Usb("CONNECTED", "x", null, null, null)));
        Assert.False(sink.Submit(ActivityTypes.File, now, null, EventData.File("CREATED", @"C:\a\b", null, @"C:\a")));
        Assert.False(sink.Submit(ActivityTypes.Network, now, null, EventData.Network("a.exe", "TCP", "1.2.3.4", 443, null, null)));
        Assert.Equal(1, q.Count);
        Assert.Equal(2, sink.DroppedNoConsent);
    }

    [Fact]
    public void EventSink_rejects_data_over_8KB()
    {
        using var dir = new TempDir();
        using var q = new OfflineEventQueue(Path.Combine(dir.Path, "q.db"));
        var g = new ConsentGate();
        g.Update(new[] { "DEVICE_INFO", "FILES" }, new[] { "DEVICE_INFO", "FILES" });
        var sink = new EventSink(q, g, NullLog.Instance);
        var huge = @"C:\a\" + new string('x', 9000);
        Assert.False(sink.Submit(ActivityTypes.File, DateTimeOffset.UtcNow, null, EventData.File("CREATED", huge, null, @"C:\a")));
        Assert.Equal(0, q.Count);
    }
}

public class UsageAggregatorTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 10, 0, 0, TimeSpan.Zero);
    private static readonly ForegroundApp Chrome = new("chrome.exe", "Google Chrome");
    private static readonly ForegroundApp Word = new("winword.exe", "Microsoft Word");

    private static List<UsageSegment> Run(UsageAggregator a, IEnumerable<(int Sec, ForegroundApp? App)> samples)
    {
        var all = new List<UsageSegment>();
        foreach (var (sec, app) in samples) all.AddRange(a.AddSample(app, T0.AddSeconds(sec)));
        return all;
    }

    [Fact]
    public void App_switch_closes_segment_with_duration()
    {
        var a = new UsageAggregator();
        var segs = Run(a, new[] { (0, (ForegroundApp?)Chrome), (5, Chrome), (10, Chrome), (15, Word), (20, Word) });
        var s = Assert.Single(segs);
        Assert.Equal("chrome.exe", s.PackageName);
        Assert.Equal(15, s.DurationSec);
        var flushed = Assert.Single(a.Flush(T0.AddSeconds(22)));
        Assert.Equal("winword.exe", flushed.PackageName);
        Assert.Equal(7, flushed.DurationSec);
    }

    [Fact]
    public void Idle_or_lock_sample_closes_segment()
    {
        var a = new UsageAggregator();
        var segs = Run(a, new[] { (0, (ForegroundApp?)Chrome), (5, Chrome), (10, null), (15, null) });
        Assert.Equal(10, Assert.Single(segs).DurationSec);
        Assert.Empty(a.Flush(T0.AddSeconds(20)));
    }

    [Fact]
    public void Gap_in_samples_ends_segment_at_last_seen()
    {
        var a = new UsageAggregator(maxGap: TimeSpan.FromSeconds(30));
        var segs = Run(a, new[] { (0, (ForegroundApp?)Chrome), (5, Chrome), (600, Chrome) }); // laptop slept
        Assert.Equal(5, Assert.Single(segs).DurationSec);
        Assert.Equal(Chrome, a.Current);
    }

    [Fact]
    public void Long_usage_is_cut_at_max_segment()
    {
        var a = new UsageAggregator(maxSegment: TimeSpan.FromMinutes(15));
        var samples = Enumerable.Range(0, 400).Select(i => (i * 5, (ForegroundApp?)Chrome)); // 33+ min
        var segs = Run(a, samples);
        Assert.Equal(2, segs.Count);
        Assert.All(segs, s => Assert.Equal(900, s.DurationSec));
        Assert.Equal(segs[0].End, segs[1].Start);
    }

    [Fact]
    public void Segment_is_split_at_utc_midnight()
    {
        var a = new UsageAggregator();
        var start = new DateTimeOffset(2026, 11, 29, 23, 59, 50, TimeSpan.Zero);
        var segs = new List<UsageSegment>();
        for (int i = 0; i <= 4; i++) segs.AddRange(a.AddSample(Chrome, start.AddSeconds(i * 5)));
        var first = Assert.Single(segs);
        Assert.Equal(new DateTimeOffset(2026, 11, 30, 0, 0, 0, TimeSpan.Zero), first.End);
        Assert.Equal(10, first.DurationSec);
    }

    [Fact]
    public void Very_short_segments_are_dropped()
    {
        var a = new UsageAggregator(minSegment: TimeSpan.FromSeconds(2));
        var segs = new List<UsageSegment>();
        segs.AddRange(a.AddSample(Chrome, T0));
        segs.AddRange(a.AddSample(Word, T0.AddSeconds(1)));
        segs.AddRange(a.AddSample(Chrome, T0.AddSeconds(6)));
        Assert.Equal("winword.exe", Assert.Single(segs).PackageName);
    }
}

public class SessionTrackerTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 8, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Dedupes_and_tracks_lock_state()
    {
        var t = new SessionTracker();
        Assert.NotNull(t.Process(new SessionChange("LOCK", "ana", T0)));
        Assert.True(t.IsLocked);
        Assert.Null(t.Process(new SessionChange("LOCK", "ana", T0.AddSeconds(1))));   // duplicate
        Assert.Null(t.Process(new SessionChange("LOCK", "ana", T0.AddMinutes(5))));   // already locked
        Assert.NotNull(t.Process(new SessionChange("UNLOCK", "ana", T0.AddMinutes(6))));
        Assert.False(t.IsLocked);
        Assert.Null(t.Process(new SessionChange("UNLOCK", "ana", T0.AddMinutes(9))));  // not locked
        Assert.Null(t.Process(new SessionChange("REBOOTING", "ana", T0.AddMinutes(9)))); // unknown kind
        Assert.NotNull(t.Process(new SessionChange("SHUTDOWN", null, T0.AddMinutes(10))));
    }
}

public class FileEventFilterTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 9, 0, 0, TimeSpan.Zero);
    private const string Docs = @"C:\Users\Ana\Documents";

    [Theory]
    [InlineData(@"C:\Users\Ana\Documents", true)]
    [InlineData(@"C:\Users\Ana\Documents\", true)]
    [InlineData(@"D:/Shared/School", true)]
    [InlineData(@"\\nas\share\kids", true)]
    [InlineData(@"C:\", false)]
    [InlineData(@"C:", false)]
    [InlineData(@"\\nas\share", false)]
    [InlineData(@"Documents", false)]
    [InlineData(@"C:\Users\..\Windows", false)]
    [InlineData("", false)]
    public void Root_validation(string root, bool ok) => Assert.Equal(ok, FileEventFilter.IsAcceptableRoot(root, out _));

    [Fact]
    public void Only_paths_strictly_inside_watched_roots_pass()
    {
        var f = new FileEventFilter(new[] { Docs + @"\", @"C:\" });
        Assert.Single(f.Roots);
        Assert.Single(f.RejectedRoots);
        Assert.NotNull(f.Process(new RawFileEvent("CREATED", Docs + @"\teme\a.docx", null, T0)));
        Assert.NotNull(f.Process(new RawFileEvent("CREATED", @"c:\users\ana\documents\b.txt", null, T0))); // case-insensitive
        Assert.Null(f.Process(new RawFileEvent("CREATED", @"C:\Users\Ana\Documents2\x.txt", null, T0)));  // prefix trap
        Assert.Null(f.Process(new RawFileEvent("CREATED", @"C:\Users\Ana\Desktop\x.txt", null, T0)));
        Assert.Null(f.Process(new RawFileEvent("CREATED", Docs, null, T0)));                              // the root itself
        var ok = f.Process(new RawFileEvent("CHANGED", Docs + @"\c.txt", null, T0))!;
        Assert.Equal(Docs, ok.WatchedRoot);
    }

    [Fact]
    public void Debounces_repeated_changes_and_change_after_create()
    {
        var f = new FileEventFilter(new[] { Docs }, TimeSpan.FromSeconds(2));
        var p = Docs + @"\a.txt";
        Assert.NotNull(f.Process(new RawFileEvent("CREATED", p, null, T0)));
        Assert.Null(f.Process(new RawFileEvent("CHANGED", p, null, T0.AddMilliseconds(100))));
        Assert.NotNull(f.Process(new RawFileEvent("CHANGED", p, null, T0.AddSeconds(3))));
        Assert.Null(f.Process(new RawFileEvent("CHANGED", p, null, T0.AddSeconds(4))));
        Assert.NotNull(f.Process(new RawFileEvent("CHANGED", p, null, T0.AddSeconds(6))));
    }

    [Fact]
    public void Ignores_office_lock_and_temp_files()
    {
        var f = new FileEventFilter(new[] { Docs });
        Assert.Null(f.Process(new RawFileEvent("CREATED", Docs + @"\~$referat.docx", null, T0)));
        Assert.Null(f.Process(new RawFileEvent("CREATED", Docs + @"\~WRL0001.tmp", null, T0)));
    }

    [Fact]
    public void Renames_across_root_boundary_become_create_or_delete()
    {
        var f = new FileEventFilter(new[] { Docs });
        var within = f.Process(new RawFileEvent("RENAMED", Docs + @"\new.txt", Docs + @"\old.txt", T0))!;
        Assert.Equal(("RENAMED", Docs + @"\old.txt"), (within.Kind, within.OldPath));
        var movedIn = f.Process(new RawFileEvent("RENAMED", Docs + @"\in.txt", @"C:\Temp\in.txt", T0))!;
        Assert.Equal("CREATED", movedIn.Kind);
        Assert.Null(movedIn.OldPath); // never leak the outside path
        var movedOut = f.Process(new RawFileEvent("RENAMED", @"C:\Temp\out.txt", Docs + @"\out.txt", T0))!;
        Assert.Equal(("DELETED", Docs + @"\out.txt"), (movedOut.Kind, movedOut.Path));
        Assert.Null(f.Process(new RawFileEvent("RENAMED", @"C:\Temp\b", @"C:\Temp\a", T0)));
    }

    [Fact]
    public void Rate_cap_limits_bursts()
    {
        var f = new FileEventFilter(new[] { Docs }, maxEventsPerMinute: 10);
        var passed = Enumerable.Range(0, 50).Count(i => f.Process(new RawFileEvent("CREATED", Docs + $@"\f{i}.txt", null, T0.AddMilliseconds(i))) != null);
        Assert.Equal(10, passed);
        Assert.Equal(40, f.DroppedRateLimited);
        Assert.NotNull(f.Process(new RawFileEvent("CREATED", Docs + @"\later.txt", null, T0.AddMinutes(1.1))));
    }
}

public class NetworkTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 9, 0, 0, TimeSpan.Zero);

    private static ConnectionInfo C(string remote, int rport, int pid = 100, string state = "ESTABLISHED", string proc = "chrome.exe", int lport = 50000)
        => new("TCP", "192.168.1.10", lport, remote, rport, state, pid, proc);

    [Fact]
    public void Reports_only_new_established_non_loopback()
    {
        var d = new NetworkConnectionDiff();
        var first = d.Update(new[] { C("142.250.180.14", 443), C("127.0.0.1", 5000), C("0.0.0.0", 0, state: "LISTEN"), C("::ffff:127.0.0.1", 80),
                                     C("140.82.112.3", 443, state: "TIME_WAIT") }, T0);
        Assert.Equal("142.250.180.14", Assert.Single(first).RemoteAddress);
        Assert.Empty(d.Update(new[] { C("142.250.180.14", 443) }, T0.AddSeconds(30)));
        var second = d.Update(new[] { C("142.250.180.14", 443), C("140.82.112.3", 443, pid: 200, proc: "git.exe") }, T0.AddSeconds(60));
        Assert.Equal("git.exe", Assert.Single(second).ProcessName);
    }

    [Fact]
    public void Cooldown_suppresses_reconnect_churn()
    {
        var d = new NetworkConnectionDiff(TimeSpan.FromMinutes(10));
        Assert.Single(d.Update(new[] { C("1.1.1.1", 443, lport: 50001) }, T0));
        Assert.Empty(d.Update(new[] { C("1.1.1.1", 443, lport: 50002) }, T0.AddMinutes(1)));  // new local port, same tuple
        Assert.Single(d.Update(new[] { C("1.1.1.1", 443, lport: 50003) }, T0.AddMinutes(11)));
    }

    [Fact]
    public void Max_per_poll_caps_output()
    {
        var d = new NetworkConnectionDiff(maxPerPoll: 5);
        var snap = Enumerable.Range(1, 20).Select(i => C($"10.0.0.{i}", 443)).ToList();
        Assert.Equal(5, d.Update(snap, T0).Count);
    }

    [Fact]
    public void Parses_MIB_TCPTABLE_OWNER_PID()
    {
        var buf = new byte[4 + 2 * TcpTableParser.Row4Size];
        BinaryPrimitives.WriteUInt32LittleEndian(buf, 2);
        WriteRow4(buf.AsSpan(4), 5, "192.168.1.10", 50123, "142.250.180.14", 443, 4242);
        WriteRow4(buf.AsSpan(4 + 24), 2, "0.0.0.0", 135, "0.0.0.0", 0, 900);
        var rows = TcpTableParser.ParseV4(buf);
        Assert.Equal(2, rows.Count);
        Assert.Equal(("192.168.1.10", 50123, "142.250.180.14", 443, "ESTABLISHED", 4242), rows[0]);
        Assert.Equal("LISTEN", rows[1].State);
    }

    [Fact]
    public void Parses_MIB_TCP6TABLE_OWNER_PID()
    {
        var buf = new byte[4 + TcpTableParser.Row6Size];
        BinaryPrimitives.WriteUInt32LittleEndian(buf, 1);
        var row = buf.AsSpan(4);
        IPAddress.Parse("2a02:2f0e::1").GetAddressBytes().CopyTo(row[..16]);
        WritePort(row.Slice(20, 4), 51000);
        IPAddress.Parse("2a00:1450:400d::200e").GetAddressBytes().CopyTo(row.Slice(24, 16));
        WritePort(row.Slice(44, 4), 443);
        BinaryPrimitives.WriteUInt32LittleEndian(row.Slice(48, 4), 5);
        BinaryPrimitives.WriteUInt32LittleEndian(row.Slice(52, 4), 777);
        var r = Assert.Single(TcpTableParser.ParseV6(buf));
        Assert.Equal(("2a02:2f0e::1", 51000, "2a00:1450:400d::200e", 443, "ESTABLISHED", 777), r);
    }

    [Fact]
    public void Truncated_buffer_is_safe()
    {
        var buf = new byte[4 + 10];
        BinaryPrimitives.WriteUInt32LittleEndian(buf, 3);
        Assert.Empty(TcpTableParser.ParseV4(buf));
    }

    private static void WriteRow4(Span<byte> row, uint state, string local, int lport, string remote, int rport, uint pid)
    {
        BinaryPrimitives.WriteUInt32LittleEndian(row, state);
        IPAddress.Parse(local).GetAddressBytes().CopyTo(row.Slice(4, 4));
        WritePort(row.Slice(8, 4), lport);
        IPAddress.Parse(remote).GetAddressBytes().CopyTo(row.Slice(12, 4));
        WritePort(row.Slice(16, 4), rport);
        BinaryPrimitives.WriteUInt32LittleEndian(row.Slice(20, 4), pid);
    }

    private static void WritePort(Span<byte> dword, int port)
    {
        dword[0] = (byte)(port >> 8);
        dword[1] = (byte)port;
        dword[2] = 0;
        dword[3] = 0;
    }
}

public class UsbParserTests
{
    [Fact]
    public void Parses_vid_pid_serial()
    {
        var ids = UsbDeviceIdParser.Parse(@"USB\VID_0781&PID_5581\4C530001230724117465");
        Assert.Equal(new UsbIds("0781", "5581", "4C530001230724117465", false), ids);
    }

    [Fact]
    public void Windows_generated_instance_is_not_a_serial()
        => Assert.Null(UsbDeviceIdParser.Parse(@"USB\VID_046D&PID_C52B\5&2A3B4C&0&1").Serial);

    [Theory]
    [InlineData(@"USB\VID_046D&PID_C52B\5&2A3B4C&0&1", true)]
    [InlineData(@"USB\VID_046D&PID_C52B&MI_00\6&1234&0&0000", false)]   // interface child
    [InlineData(@"USB\ROOT_HUB30\4&2E3A6B&0&0", false)]                  // root hub
    [InlineData(@"HID\VID_046D&PID_C52B&MI_00\7&1&0&0000", false)]       // not USB bus enumerator
    [InlineData(@"USBSTOR\DISK&VEN_SANDISK\4C53&0", false)]
    [InlineData(null, false)]
    public void ShouldReport(string? id, bool expected) => Assert.Equal(expected, UsbDeviceIdParser.ShouldReport(id));
}

public class ParentalPolicyTests
{
    private static readonly ForegroundApp Game = new("game.exe", "Some Game");

    [Theory]
    [InlineData("22:00", "07:00", 23, 30, true, "2026-11-29")]
    [InlineData("22:00", "07:00", 6, 59, true, "2026-11-28")]
    [InlineData("22:00", "07:00", 7, 0, false, "")]
    [InlineData("13:00", "15:00", 14, 0, true, "2026-11-29")]
    [InlineData("13:00", "15:00", 12, 59, false, "")]
    public void Downtime_window(string start, string end, int h, int m, bool inside, string id)
    {
        var local = new DateTimeOffset(2026, 11, 29, h, m, 0, TimeSpan.Zero);
        Assert.Equal(inside, ParentalPolicyEvaluator.TryWindow(new Downtime(true, start, end, null), local, out var wid));
        Assert.Equal(id, wid);
    }

    [Fact]
    public void Blocked_limit_and_downtime_are_reported_once()
    {
        var e = new ParentalPolicyEvaluator();
        e.UpdatePolicy(new DevicePolicy
        {
            BlockedApps = new[] { "GAME.EXE" },
            AppLimits = new[] { new AppLimit("game.exe", 1) },
            Downtime = new Downtime(true, "10:00", "11:00", "UTC"),
        });
        var t = new DateTimeOffset(2026, 11, 29, 9, 59, 0, TimeSpan.Zero);
        var v1 = e.OnSample(Game, t, TimeSpan.FromSeconds(5));
        Assert.Equal(new[] { "APP_BLOCKED" }, v1.Select(v => v.Rule));
        var all = new List<Violation>();
        for (int i = 1; i <= 13; i++) all.AddRange(e.OnSample(Game, t.AddSeconds(5 * i), TimeSpan.FromSeconds(5)));
        Assert.Equal(1, all.Count(v => v.Rule == "LIMIT_REACHED"));
        Assert.Equal(1, all.Count(v => v.Rule == "DOWNTIME"));
        Assert.Equal(0, all.Count(v => v.Rule == "APP_BLOCKED")); // within 10 min interval
        Assert.Equal(70, e.UsageTodaySec("game.exe"));
    }
}
