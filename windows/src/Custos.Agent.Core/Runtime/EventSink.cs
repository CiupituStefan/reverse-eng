using System.Text.Json.Nodes;
using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Queue;

namespace Custos.Agent.Core.Runtime;

/// <summary>
/// The one door through which every collected event enters the queue. Enforces agent rule 4
/// ("never collect data for scopes not consented") centrally: a non-consented event is discarded
/// here and never written to disk. Also enforces the 8 KB data limit.
/// </summary>
public sealed class EventSink
{
    public const int MaxDataBytes = 8 * 1024;

    private readonly OfflineEventQueue _queue;
    private readonly ConsentGate _gate;
    private readonly IAgentLog _log;
    private long _accepted, _droppedNoConsent, _droppedTooLarge;

    public event Action? Enqueued;

    public EventSink(OfflineEventQueue queue, ConsentGate gate, IAgentLog log)
    {
        _queue = queue;
        _gate = gate;
        _log = log;
    }

    public long Accepted => Interlocked.Read(ref _accepted);
    public long DroppedNoConsent => Interlocked.Read(ref _droppedNoConsent);
    public long DroppedTooLarge => Interlocked.Read(ref _droppedTooLarge);

    public bool Submit(string type, DateTimeOffset occurredAt, DateTimeOffset? endedAt, JsonObject data)
    {
        if (!_gate.IsAllowed(type))
        {
            Interlocked.Increment(ref _droppedNoConsent);
            return false;
        }
        if (System.Text.Encoding.UTF8.GetByteCount(data.ToJsonString()) > MaxDataBytes)
        {
            Interlocked.Increment(ref _droppedTooLarge);
            _log.Warn($"Dropped {type} event: data exceeds 8 KB.");
            return false;
        }
        _queue.Enqueue(new DeviceEvent
        {
            ClientEventId = Guid.NewGuid().ToString(),
            Type = type,
            OccurredAt = occurredAt,
            EndedAt = endedAt,
            Data = data,
        });
        Interlocked.Increment(ref _accepted);
        Enqueued?.Invoke();
        return true;
    }
}
