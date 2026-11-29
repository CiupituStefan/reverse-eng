using System.Text.Json;
using System.Text.Json.Nodes;
using Custos.Agent.Core.Contract;
using Microsoft.Data.Sqlite;

namespace Custos.Agent.Core.Queue;

public sealed record QueuedEvent(long RowId, DeviceEvent Event);

/// <summary>
/// Durable local queue (agent rule 5): SQLite, bounded to <see cref="MaxAge"/> (7 days) and
/// <see cref="MaxItems"/> (50 000). Oldest items are dropped first when the bound is hit.
/// Thread-safe (single connection guarded by a lock).
/// </summary>
public sealed class OfflineEventQueue : IDisposable
{
    public static readonly TimeSpan DefaultMaxAge = TimeSpan.FromDays(7);
    public const int DefaultMaxItems = 50_000;

    private readonly SqliteConnection _conn;
    private readonly TimeProvider _time;
    private readonly object _lock = new();
    private int _count;

    public TimeSpan MaxAge { get; }
    public int MaxItems { get; }
    public long DroppedForBounds { get; private set; }

    public OfflineEventQueue(string dbPath, TimeProvider? time = null, int maxItems = DefaultMaxItems, TimeSpan? maxAge = null)
    {
        _time = time ?? TimeProvider.System;
        MaxItems = maxItems;
        MaxAge = maxAge ?? DefaultMaxAge;
        var cs = new SqliteConnectionStringBuilder { DataSource = dbPath, Mode = SqliteOpenMode.ReadWriteCreate, Pooling = false }.ToString();
        _conn = new SqliteConnection(cs);
        _conn.Open();
        Exec("PRAGMA journal_mode=WAL;");
        Exec("PRAGMA synchronous=NORMAL;");
        Exec("""
            CREATE TABLE IF NOT EXISTS events(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              client_event_id TEXT NOT NULL UNIQUE,
              type TEXT NOT NULL,
              occurred_at_ms INTEGER NOT NULL,
              enqueued_at_ms INTEGER NOT NULL,
              ended_at TEXT NULL,
              data TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS ix_events_occurred ON events(occurred_at_ms);
            """);
        _count = Convert.ToInt32(Scalar("SELECT COUNT(*) FROM events;"));
        Prune();
    }

    public int Count { get { lock (_lock) return _count; } }

    public void Enqueue(DeviceEvent e)
    {
        lock (_lock)
        {
            using var cmd = _conn.CreateCommand();
            cmd.CommandText = """
                INSERT OR IGNORE INTO events(client_event_id,type,occurred_at_ms,enqueued_at_ms,ended_at,data)
                VALUES($id,$type,$occ,$enq,$end,$data);
                """;
            cmd.Parameters.AddWithValue("$id", e.ClientEventId);
            cmd.Parameters.AddWithValue("$type", e.Type);
            cmd.Parameters.AddWithValue("$occ", e.OccurredAt.ToUnixTimeMilliseconds());
            cmd.Parameters.AddWithValue("$enq", _time.GetUtcNow().ToUnixTimeMilliseconds());
            cmd.Parameters.AddWithValue("$end", e.EndedAt is { } end ? end.ToUnixTimeMilliseconds().ToString() : DBNull.Value);
            cmd.Parameters.AddWithValue("$data", e.Data.ToJsonString());
            _count += cmd.ExecuteNonQuery();
            if (_count > MaxItems) DropOldest(_count - MaxItems);
        }
    }

    /// <summary>Oldest-first batch; items stay in the queue until <see cref="Remove"/> is called after a 202.</summary>
    public IReadOnlyList<QueuedEvent> PeekBatch(int max)
    {
        lock (_lock)
        {
            using var cmd = _conn.CreateCommand();
            cmd.CommandText = "SELECT id,client_event_id,type,occurred_at_ms,ended_at,data FROM events ORDER BY id LIMIT $n;";
            cmd.Parameters.AddWithValue("$n", max);
            using var r = cmd.ExecuteReader();
            var list = new List<QueuedEvent>();
            while (r.Read())
            {
                var data = JsonNode.Parse(r.GetString(5)) as JsonObject ?? new JsonObject();
                list.Add(new QueuedEvent(r.GetInt64(0), new DeviceEvent
                {
                    ClientEventId = r.GetString(1),
                    Type = r.GetString(2),
                    OccurredAt = DateTimeOffset.FromUnixTimeMilliseconds(r.GetInt64(3)),
                    EndedAt = r.IsDBNull(4) ? null : DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(r.GetString(4))),
                    Data = data,
                }));
            }
            return list;
        }
    }

    public void Remove(IEnumerable<long> rowIds)
    {
        lock (_lock)
        {
            using var tx = _conn.BeginTransaction();
            using var cmd = _conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "DELETE FROM events WHERE id=$id;";
            var p = cmd.Parameters.Add("$id", SqliteType.Integer);
            foreach (var id in rowIds)
            {
                p.Value = id;
                _count -= cmd.ExecuteNonQuery();
            }
            tx.Commit();
        }
    }

    /// <summary>Removes queued events of the given types (used when consent for a scope is withdrawn).</summary>
    public int RemoveTypes(IEnumerable<string> types)
    {
        var list = types.Distinct().ToList();
        if (list.Count == 0) return 0;
        lock (_lock)
        {
            using var cmd = _conn.CreateCommand();
            var names = list.Select((_, i) => "$t" + i).ToList();
            cmd.CommandText = $"DELETE FROM events WHERE type IN ({string.Join(",", names)});";
            for (int i = 0; i < list.Count; i++) cmd.Parameters.AddWithValue(names[i], list[i]);
            var n = cmd.ExecuteNonQuery();
            _count -= n;
            return n;
        }
    }

    /// <summary>Drops items older than MaxAge and enforces MaxItems.</summary>
    public int Prune()
    {
        lock (_lock)
        {
            var cutoff = (_time.GetUtcNow() - MaxAge).ToUnixTimeMilliseconds();
            using var cmd = _conn.CreateCommand();
            cmd.CommandText = "DELETE FROM events WHERE occurred_at_ms < $c OR enqueued_at_ms < $c;";
            cmd.Parameters.AddWithValue("$c", cutoff);
            var n = cmd.ExecuteNonQuery();
            _count -= n;
            DroppedForBounds += n;
            if (_count > MaxItems) n += DropOldest(_count - MaxItems);
            return n;
        }
    }

    /// <summary>Wipes everything (HTTP 410 / user disconnect).</summary>
    public void Clear()
    {
        lock (_lock)
        {
            Exec("DELETE FROM events;");
            Exec("VACUUM;");
            _count = 0;
        }
    }

    private int DropOldest(int n)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = "DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY id LIMIT $n);";
        cmd.Parameters.AddWithValue("$n", n);
        var removed = cmd.ExecuteNonQuery();
        _count -= removed;
        DroppedForBounds += removed;
        return removed;
    }

    private void Exec(string sql)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = sql;
        cmd.ExecuteNonQuery();
    }

    private object Scalar(string sql)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = sql;
        return cmd.ExecuteScalar()!;
    }

    public void Dispose()
    {
        lock (_lock) _conn.Dispose();
    }
}
