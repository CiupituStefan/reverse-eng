namespace Custos.Agent.Core.Runtime;

public interface IAgentLog
{
    void Info(string message);
    void Warn(string message);
    void Error(string message, Exception? ex = null);
}

public sealed record LogEntry(DateTimeOffset At, string Level, string Message);

/// <summary>In-memory ring buffer (for the diagnostics window) with an optional file sink.
/// The log never contains event payloads (paths, addresses, etc.), only counts and statuses.</summary>
public sealed class RingBufferLog : IAgentLog
{
    private readonly LinkedList<LogEntry> _entries = new();
    private readonly int _capacity;
    private readonly string? _filePath;
    private readonly object _lock = new();

    public RingBufferLog(int capacity = 500, string? filePath = null)
    {
        _capacity = capacity;
        _filePath = filePath;
    }

    public IReadOnlyList<LogEntry> Snapshot()
    {
        lock (_lock) return _entries.ToList();
    }

    public void Info(string message) => Add("INFO", message);
    public void Warn(string message) => Add("WARN", message);
    public void Error(string message, Exception? ex = null) => Add("ERROR", ex == null ? message : $"{message}: {ex.GetType().Name}: {ex.Message}");

    private void Add(string level, string message)
    {
        var e = new LogEntry(DateTimeOffset.UtcNow, level, message);
        lock (_lock)
        {
            _entries.AddLast(e);
            while (_entries.Count > _capacity) _entries.RemoveFirst();
            if (_filePath != null)
            {
                try
                {
                    var fi = new FileInfo(_filePath);
                    if (fi.Exists && fi.Length > 2 * 1024 * 1024) fi.Delete(); // keep the log small
                    File.AppendAllText(_filePath, $"{e.At:O} {level} {message}{Environment.NewLine}");
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
    }
}

public sealed class NullLog : IAgentLog
{
    public static readonly NullLog Instance = new();
    public void Info(string message) { }
    public void Warn(string message) { }
    public void Error(string message, Exception? ex = null) { }
}
