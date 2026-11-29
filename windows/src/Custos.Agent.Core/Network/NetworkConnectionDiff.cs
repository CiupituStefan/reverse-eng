using System.Buffers.Binary;
using System.Net;
using Custos.Agent.Core.Platform;

namespace Custos.Agent.Core.Network;

/// <summary>
/// Converts periodic connection-table snapshots into "new outbound/inbound connection" events.
/// Metadata only (process, remote address/port, local port, state) — no payloads, no DNS lookups.
/// Only ESTABLISHED TCP connections to non-loopback addresses are reported; the same
/// (process, remote, port) tuple is reported at most once per <see cref="Cooldown"/>.
/// </summary>
public sealed class NetworkConnectionDiff
{
    private HashSet<string> _previous = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DateTimeOffset> _lastReported = new(StringComparer.OrdinalIgnoreCase);

    public TimeSpan Cooldown { get; }
    public int MaxPerPoll { get; }

    public NetworkConnectionDiff(TimeSpan? cooldown = null, int maxPerPoll = 100)
    {
        Cooldown = cooldown ?? TimeSpan.FromMinutes(10);
        MaxPerPoll = maxPerPoll;
    }

    public IReadOnlyList<ConnectionInfo> Update(IReadOnlyList<ConnectionInfo> snapshot, DateTimeOffset now)
    {
        var current = new HashSet<string>(StringComparer.Ordinal);
        var result = new List<ConnectionInfo>();
        foreach (var c in snapshot)
        {
            if (!IsReportable(c)) continue;
            var key = $"{c.Protocol}|{c.LocalPort}|{c.RemoteAddress}|{c.RemotePort}|{c.ProcessId}";
            current.Add(key);
            if (_previous.Contains(key)) continue;

            var coolKey = $"{c.ProcessName ?? c.ProcessId.ToString()}|{c.RemoteAddress}|{c.RemotePort}";
            if (_lastReported.TryGetValue(coolKey, out var last) && now - last < Cooldown) continue;
            if (result.Count >= MaxPerPoll) continue;
            _lastReported[coolKey] = now;
            result.Add(c);
        }
        _previous = current;
        if (_lastReported.Count > 5000)
            foreach (var k in _lastReported.Where(kv => now - kv.Value > Cooldown).Select(kv => kv.Key).ToList()) _lastReported.Remove(k);
        return result;
    }

    public static bool IsReportable(ConnectionInfo c)
    {
        if (c.Protocol != "TCP" || c.State != "ESTABLISHED") return false;
        if (!IPAddress.TryParse(c.RemoteAddress, out var ip)) return false;
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (IPAddress.IsLoopback(ip)) return false;
        if (ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any)) return false;
        return true;
    }
}

/// <summary>
/// Parses the buffers returned by iphlpapi!GetExtendedTcpTable(TCP_TABLE_OWNER_PID_ALL) for
/// AF_INET (MIB_TCPTABLE_OWNER_PID) and AF_INET6 (MIB_TCP6TABLE_OWNER_PID). Pure byte parsing so it
/// is unit-tested on any OS; the Windows project only does the P/Invoke.
/// </summary>
public static class TcpTableParser
{
    public const int Row4Size = 24;
    public const int Row6Size = 56;

    public static string StateName(uint s) => s switch
    {
        1 => "CLOSED", 2 => "LISTEN", 3 => "SYN_SENT", 4 => "SYN_RCVD", 5 => "ESTABLISHED", 6 => "FIN_WAIT1",
        7 => "FIN_WAIT2", 8 => "CLOSE_WAIT", 9 => "CLOSING", 10 => "LAST_ACK", 11 => "TIME_WAIT", 12 => "DELETE_TCB",
        _ => "UNKNOWN",
    };

    // dwLocalPort/dwRemotePort: port in network byte order in the low-order 16 bits (first two bytes in memory).
    private static int Port(ReadOnlySpan<byte> dword) => (dword[0] << 8) | dword[1];

    public static List<(string Local, int LocalPort, string Remote, int RemotePort, string State, int Pid)> ParseV4(ReadOnlySpan<byte> buf)
    {
        var list = new List<(string, int, string, int, string, int)>();
        if (buf.Length < 4) return list;
        var n = BinaryPrimitives.ReadUInt32LittleEndian(buf);
        for (int i = 0; i < n; i++)
        {
            int o = 4 + i * Row4Size;
            if (o + Row4Size > buf.Length) break;
            var row = buf.Slice(o, Row4Size);
            var state = BinaryPrimitives.ReadUInt32LittleEndian(row);
            var local = new IPAddress(row.Slice(4, 4)).ToString();
            var lport = Port(row.Slice(8, 4));
            var remote = new IPAddress(row.Slice(12, 4)).ToString();
            var rport = Port(row.Slice(16, 4));
            var pid = (int)BinaryPrimitives.ReadUInt32LittleEndian(row.Slice(20, 4));
            list.Add((local, lport, remote, rport, StateName(state), pid));
        }
        return list;
    }

    public static List<(string Local, int LocalPort, string Remote, int RemotePort, string State, int Pid)> ParseV6(ReadOnlySpan<byte> buf)
    {
        var list = new List<(string, int, string, int, string, int)>();
        if (buf.Length < 4) return list;
        var n = BinaryPrimitives.ReadUInt32LittleEndian(buf);
        for (int i = 0; i < n; i++)
        {
            int o = 4 + i * Row6Size;
            if (o + Row6Size > buf.Length) break;
            var row = buf.Slice(o, Row6Size);
            var local = new IPAddress(row.Slice(0, 16)).ToString();
            var lport = Port(row.Slice(20, 4));
            var remote = new IPAddress(row.Slice(24, 16)).ToString();
            var rport = Port(row.Slice(44, 4));
            var state = BinaryPrimitives.ReadUInt32LittleEndian(row.Slice(48, 4));
            var pid = (int)BinaryPrimitives.ReadUInt32LittleEndian(row.Slice(52, 4));
            list.Add((local, lport, remote, rport, StateName(state), pid));
        }
        return list;
    }
}
