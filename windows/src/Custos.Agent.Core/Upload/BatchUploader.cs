using System.Net;
using Custos.Agent.Core.Api;
using Custos.Agent.Core.Consent;
using Custos.Agent.Core.Contract;
using Custos.Agent.Core.Queue;
using Custos.Agent.Core.Runtime;

namespace Custos.Agent.Core.Upload;

/// <summary>Exponential backoff with "full jitter": delay = random(0, min(cap, base * 2^attempt)).</summary>
public sealed class Backoff
{
    private readonly Random _rng;
    public TimeSpan Base { get; }
    public TimeSpan Cap { get; }
    public int Attempt { get; private set; }

    public Backoff(TimeSpan? @base = null, TimeSpan? cap = null, Random? rng = null)
    {
        Base = @base ?? TimeSpan.FromSeconds(2);
        Cap = cap ?? TimeSpan.FromMinutes(15);
        _rng = rng ?? Random.Shared;
    }

    public TimeSpan CurrentCeiling()
    {
        var ms = Base.TotalMilliseconds * Math.Pow(2, Math.Min(Attempt, 30));
        return TimeSpan.FromMilliseconds(Math.Min(ms, Cap.TotalMilliseconds));
    }

    /// <summary>Returns the next delay and advances the attempt counter.</summary>
    public TimeSpan Next()
    {
        var ceiling = CurrentCeiling();
        Attempt++;
        // Never 0 so we don't spin; at least 10% of the ceiling.
        var min = ceiling.TotalMilliseconds * 0.1;
        return TimeSpan.FromMilliseconds(min + _rng.NextDouble() * (ceiling.TotalMilliseconds - min));
    }

    public void Reset() => Attempt = 0;
}

public enum DrainOutcome { Empty, Uploaded, RetryLater, Revoked, Unauthorized }

public sealed record DrainResult(DrainOutcome Outcome, int Uploaded, int Dropped, TimeSpan? RetryAfter, string? Message);

/// <summary>
/// Drains the offline queue in batches of up to 500 (API 3.4). Error handling:
/// 202 -> remove; 403 ConsentRequired -> drop queued events of the listed types + ask for policy refresh;
/// 410 -> report Revoked (caller wipes); 429/5xx/transport -> back off (honouring Retry-After);
/// 400 -> bisect the batch to isolate and drop the single invalid event; 401 -> stop, report.
/// </summary>
public sealed class BatchUploader
{
    public const int MaxBatch = 500;

    private readonly OfflineEventQueue _queue;
    private readonly CustosApiClient _api;
    private readonly ConsentGate _gate;
    private readonly IAgentLog _log;
    private readonly Backoff _backoff;
    private int _batchSize = MaxBatch;

    /// <summary>Raised after a 403 ConsentRequired so the runtime can re-fetch the policy.</summary>
    public event Action? ConsentMismatch;

    public BatchUploader(OfflineEventQueue queue, CustosApiClient api, ConsentGate gate, IAgentLog log, Backoff? backoff = null)
    {
        _queue = queue;
        _api = api;
        _gate = gate;
        _log = log;
        _backoff = backoff ?? new Backoff();
    }

    public Backoff Backoff => _backoff;

    /// <summary>Uploads until the queue is empty or an error stops it. Never sleeps: the caller waits RetryAfter.</summary>
    public async Task<DrainResult> DrainAsync(CancellationToken ct)
    {
        int uploaded = 0, dropped = 0;
        _queue.Prune();
        while (!ct.IsCancellationRequested)
        {
            var batch = _queue.PeekBatch(_batchSize);
            if (batch.Count == 0)
            {
                _batchSize = MaxBatch;
                return new DrainResult(uploaded > 0 ? DrainOutcome.Uploaded : DrainOutcome.Empty, uploaded, dropped, null, null);
            }

            // Defence in depth: never send a type whose scope is not (or no longer) consented.
            var notAllowed = batch.Where(q => !_gate.IsAllowed(q.Event.Type)).Select(q => q.RowId).ToList();
            if (notAllowed.Count > 0)
            {
                _queue.Remove(notAllowed);
                dropped += notAllowed.Count;
                _log.Warn($"Dropped {notAllowed.Count} queued events whose scope is no longer consented.");
                continue;
            }

            try
            {
                var resp = await _api.UploadEventsAsync(batch.Select(q => q.Event).ToList(), ct).ConfigureAwait(false);
                _queue.Remove(batch.Select(q => q.RowId));
                uploaded += batch.Count;
                _backoff.Reset();
                if (_batchSize < MaxBatch) _batchSize = Math.Min(MaxBatch, _batchSize * 2);
                _log.Info($"Uploaded {batch.Count} events (accepted {resp?.Accepted}, duplicates {resp?.Duplicates}).");
            }
            catch (DeviceRevokedException)
            {
                return new DrainResult(DrainOutcome.Revoked, uploaded, dropped, null, "Device revoked (410)");
            }
            catch (ConsentRequiredException ex)
            {
                var types = ex.Missing.Select(m => m.Type).ToList();
                if (types.Count == 0)
                {
                    // Server did not say which; drop types we cannot prove are allowed is impossible -> refresh policy and retry later.
                    ConsentMismatch?.Invoke();
                    return new DrainResult(DrainOutcome.RetryLater, uploaded, dropped, TimeSpan.FromSeconds(30), "ConsentRequired without details");
                }
                var n = _queue.RemoveTypes(types);
                dropped += n;
                _log.Warn($"Server rejected batch: ConsentRequired for {string.Join(",", ex.Missing.Select(m => $"{m.Type}->{m.RequiredScope}"))}; dropped {n} queued events.");
                ConsentMismatch?.Invoke();
            }
            catch (ApiException ex) when (ex.StatusCode == HttpStatusCode.BadRequest)
            {
                if (batch.Count == 1)
                {
                    _queue.Remove(new[] { batch[0].RowId });
                    dropped++;
                    _log.Error($"Dropped invalid event {batch[0].Event.Type} {batch[0].Event.ClientEventId}: {ex.Error?.Message}");
                }
                else
                {
                    _batchSize = Math.Max(1, batch.Count / 2);
                }
            }
            catch (ApiException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized)
            {
                return new DrainResult(DrainOutcome.Unauthorized, uploaded, dropped, _backoff.Next(), "HTTP 401: device token rejected");
            }
            catch (ApiException ex)
            {
                var delay = ex.RetryAfter ?? _backoff.Next();
                if (ex.RetryAfter != null) _backoff.Next(); // still escalate in case Retry-After is tiny
                return new DrainResult(DrainOutcome.RetryLater, uploaded, dropped, delay, ex.Message);
            }
            catch (ApiTransportException ex)
            {
                return new DrainResult(DrainOutcome.RetryLater, uploaded, dropped, _backoff.Next(), ex.Message);
            }
        }
        return new DrainResult(DrainOutcome.RetryLater, uploaded, dropped, null, "cancelled");
    }
}
