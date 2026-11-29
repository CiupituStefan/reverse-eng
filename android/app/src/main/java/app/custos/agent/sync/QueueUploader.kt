package app.custos.agent.sync

import app.custos.agent.data.api.ApiResult
import app.custos.agent.data.api.CustosApi
import app.custos.agent.data.api.EventDto
import app.custos.agent.data.api.EventsRequest
import app.custos.agent.data.api.LocationDto
import app.custos.agent.data.api.LocationsRequest
import app.custos.agent.domain.ActivityType
import app.custos.agent.domain.BackoffPolicy
import app.custos.agent.domain.ConsentGate
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.QueuePolicy

enum class QueueKind { EVENT, LOCATION }

data class QueuedItem(
    val id: Long,
    val kind: QueueKind,
    /** ActivityType name for events, "LOCATION" for locations. */
    val type: String,
    val payloadJson: String,
    val createdAtMs: Long,
)

/** Persistence abstraction for the offline queue (Room in production, in-memory in tests). */
interface QueueStore {
    suspend fun enqueue(kind: QueueKind, type: String, payloadJson: String, createdAtMs: Long)
    suspend fun oldest(kind: QueueKind, limit: Int): List<QueuedItem>
    suspend fun delete(ids: Collection<Long>)
    suspend fun deleteTypes(types: Collection<String>)
    suspend fun count(): Int
    suspend fun clear()
    /** Applies the 7-day / 50k bounds. Returns the number of evicted items. */
    suspend fun enforceBounds(nowMs: Long): Int
}

/** Persistent backoff state (stored in prefs in production). */
interface BackoffState {
    var attempt: Int
    var nextAttemptAtMs: Long
}

sealed interface FlushOutcome {
    data class Done(val uploaded: Int, val droppedInvalid: Int, val droppedNoConsent: Int) : FlushOutcome
    data class Deferred(val untilMs: Long, val reason: String, val uploaded: Int) : FlushOutcome
    data object Gone : FlushOutcome
    data object Unauthorized : FlushOutcome
}

/**
 * Drains the offline queue in batches of <= 500 (API 3.4/3.5).
 *  - success: deletes the batch, resets backoff
 *  - 403 ConsentRequired: asks [onConsentRequired] to refresh scopes, purges queued items of the
 *    rejected types (they must not have been collected) and continues
 *  - 410: returns [FlushOutcome.Gone] (caller wipes everything)
 *  - 429 / 5xx / network: exponential backoff with jitter, honouring Retry-After
 *  - other 4xx (validation): the batch is dropped so one bad item cannot block the queue forever
 */
class QueueUploader(
    private val api: CustosApi,
    private val store: QueueStore,
    private val backoff: BackoffState,
    private val policy: BackoffPolicy = BackoffPolicy(),
    private val scopes: () -> Set<ConsentScope>,
    private val onConsentRequired: suspend (types: List<String>) -> Unit = {},
    private val clock: () -> Long = System::currentTimeMillis,
    private val batchSize: Int = QueuePolicy.MAX_BATCH,
) {
    suspend fun flush(ignoreBackoff: Boolean = false): FlushOutcome {
        val now = clock()
        if (!ignoreBackoff && backoff.nextAttemptAtMs > now) {
            return FlushOutcome.Deferred(backoff.nextAttemptAtMs, "backoff", 0)
        }
        var uploaded = 0
        var droppedInvalid = 0
        var droppedNoConsent = purgeUnconsented()
        var consentRetries = 0

        for (kind in QueueKind.entries) {
            if (kind == QueueKind.LOCATION && ConsentScope.LOCATION !in scopes()) continue
            while (true) {
                val batch = store.oldest(kind, batchSize)
                if (batch.isEmpty()) break
                val result: ApiResult<*> = when (kind) {
                    QueueKind.EVENT -> api.events(EventsRequest(batch.map { api.json.decodeFromString(EventDto.serializer(), it.payloadJson) }))
                    QueueKind.LOCATION -> api.locations(LocationsRequest(batch.map { api.json.decodeFromString(LocationDto.serializer(), it.payloadJson) }))
                }
                when (result) {
                    is ApiResult.Success<*> -> {
                        store.delete(batch.map { it.id })
                        uploaded += batch.size
                        backoff.attempt = 0
                        backoff.nextAttemptAtMs = 0
                    }
                    is ApiResult.ConsentRequired -> {
                        if (consentRetries++ >= 2) return defer(null, "consent", uploaded)
                        onConsentRequired(result.types)
                        val rejected = result.types.toMutableSet()
                        if (kind == QueueKind.LOCATION) rejected += "LOCATION"
                        val before = store.count()
                        store.deleteTypes(rejected)
                        droppedNoConsent += (before - store.count()) + purgeUnconsented()
                    }
                    ApiResult.Gone -> return FlushOutcome.Gone
                    ApiResult.Unauthorized -> return FlushOutcome.Unauthorized
                    is ApiResult.RateLimited -> return defer(result.retryAfterSec, "rate-limited", uploaded)
                    is ApiResult.NetworkError -> return defer(null, "network", uploaded)
                    is ApiResult.HttpError -> {
                        if (result.isServerError || result.code == 408) return defer(result.retryAfterSec, "http ${result.code}", uploaded)
                        store.delete(batch.map { it.id })
                        droppedInvalid += batch.size
                    }
                }
            }
        }
        return FlushOutcome.Done(uploaded, droppedInvalid, droppedNoConsent)
    }

    /** Removes queued events whose scope is no longer consented (consent may have been narrowed). */
    private suspend fun purgeUnconsented(): Int {
        val s = scopes()
        val forbidden = ActivityType.entries.filter { !ConsentGate.allows(it, s) }.map { it.name }.toMutableList()
        if (ConsentScope.LOCATION !in s) forbidden += "LOCATION"
        val before = store.count()
        store.deleteTypes(forbidden)
        return before - store.count()
    }

    private fun defer(retryAfterSec: Long?, reason: String, uploaded: Int): FlushOutcome {
        val delay = policy.delayMs(backoff.attempt, retryAfterSec)
        backoff.attempt = backoff.attempt + 1
        backoff.nextAttemptAtMs = clock() + delay
        return FlushOutcome.Deferred(backoff.nextAttemptAtMs, reason, uploaded)
    }
}
