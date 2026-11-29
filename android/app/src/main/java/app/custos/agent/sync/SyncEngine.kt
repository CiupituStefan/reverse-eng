package app.custos.agent.sync

import android.util.Log
import app.custos.agent.BuildConfig
import app.custos.agent.data.api.ApiResult
import app.custos.agent.data.api.ApplicationsRequest
import app.custos.agent.data.api.BatteryDto
import app.custos.agent.data.api.CommandResultRequest
import app.custos.agent.data.api.CustosApi
import app.custos.agent.data.api.DevicePolicyDto
import app.custos.agent.data.api.EventDto
import app.custos.agent.data.api.HeartbeatRequest
import app.custos.agent.data.api.LocationDto
import app.custos.agent.data.api.PermissionDto
import app.custos.agent.data.api.PushTokenRequest
import app.custos.agent.data.local.AgentStore
import app.custos.agent.domain.BatteryEventPolicy
import app.custos.agent.domain.BatterySample
import app.custos.agent.domain.ConsentGate
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.DowntimeWindow
import app.custos.agent.domain.ParentalRules
import app.custos.agent.domain.PolicyViolationDetector
import app.custos.agent.domain.UsageAggregator
import app.custos.agent.domain.ViolationRule
import app.custos.agent.platform.DeviceInfoCollector
import app.custos.agent.platform.InventoryCollector
import app.custos.agent.platform.LocationCollector
import app.custos.agent.platform.Notifier
import app.custos.agent.platform.PermissionInspector
import app.custos.agent.platform.UsageCollector
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * One sync cycle = heartbeat -> (policy/commands if signalled) -> consent-gated collection ->
 * queue flush. Called by the foreground service ticker, WorkManager and SYNC_NOW.
 */
class SyncEngine(
    private val store: AgentStore,
    private val queue: QueueStore,
    private val apiFactory: () -> CustosApi?,
    private val deviceInfo: DeviceInfoCollector,
    private val permissions: PermissionInspector,
    private val usage: UsageCollector,
    private val inventory: InventoryCollector,
    private val location: LocationCollector,
    private val notifier: Notifier,
    private val messages: UserMessages,
    private val push: PushTokenProvider,
    private val onGone: suspend () -> Unit,
    private val onScopesChanged: () -> Unit,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val mutex = Mutex()
    private val aggregatorIgnore by lazy { setOf(BuildConfig.APPLICATION_ID) }

    fun effectiveScopes(): Set<ConsentScope> = ConsentGate.effective(store.localScopes, store.serverScopes)

    private class GoneSignal : RuntimeException()

    suspend fun runCycle(reason: String, forceFlush: Boolean = false): Boolean = mutex.withLock {
        if (!store.isEnrolled || store.disconnected) return false
        val api = apiFactory() ?: return false
        try {
            heartbeat(api)
            collect(api)
            flush(api, forceFlush)
            store.lastSyncAt = clock()
            store.lastError = null
            true
        } catch (_: GoneSignal) {
            onGone()
            false
        } catch (e: Exception) {
            Log.w(TAG, "cycle '$reason' failed", e)
            store.lastError = "${e.javaClass.simpleName}: ${e.message}"
            false
        }
    }

    private fun <T> ApiResult<T>.orGone(): ApiResult<T> = if (this is ApiResult.Gone) throw GoneSignal() else this

    private suspend fun heartbeat(api: CustosApi) {
        val bat = deviceInfo.battery()
        val req = HeartbeatRequest(
            agentVersion = BuildConfig.VERSION_NAME,
            osVersion = deviceInfo.osVersion,
            battery = bat?.let { BatteryDto(it.level, it.charging) },
            network = deviceInfo.network().name,
            permissions = permissions.snapshot().map { PermissionDto(it.first, it.second.name) },
        )
        val r = api.heartbeat(req).orGone()
        if (r is ApiResult.Success) {
            store.lastHeartbeatAt = clock()
            r.value.heartbeatIntervalSec?.let { store.heartbeatIntervalSec = it.coerceIn(60, 3600) }
            val cached = store.policy?.version
            if (cached == null || (r.value.policyVersion != null && r.value.policyVersion != cached)) refreshPolicy(api)
            if (r.value.pendingCommands > 0) runCommands(api)
        }
    }

    suspend fun refreshPolicy(api: CustosApi): DevicePolicyDto? {
        val r = api.policy().orGone()
        if (r !is ApiResult.Success) return null
        val before = effectiveScopes()
        store.policy = r.value
        store.heartbeatIntervalSec = r.value.heartbeatIntervalSec.coerceIn(60, 3600)
        if (effectiveScopes() != before) onScopesChanged()
        return r.value
    }

    private suspend fun runCommands(api: CustosApi) {
        val r = api.commands().orGone()
        if (r !is ApiResult.Success) return
        for (cmd in r.value.commands) {
            val action = CommandRouter.route(cmd, effectiveScopes(), permissions.hasFineOrCoarseLocation(), clock())
            val result: CommandResultRequest = when (action) {
                CommandAction.SyncNow -> {
                    // The current cycle continues with collection + flush right after this.
                    CommandResultRequest("SUCCEEDED", "sync cycle running")
                }
                CommandAction.RefreshPolicy -> if (refreshPolicy(api) != null) CommandResultRequest("SUCCEEDED") else CommandResultRequest("FAILED", "policy fetch failed")
                CommandAction.LocateNow -> {
                    val fix = location.currentFix()
                    if (fix == null) CommandResultRequest("FAILED", "no location fix available") else {
                        enqueueLocation(EventFactory.location(fix.lat, fix.lng, fix.accuracyM, fix.altitudeM, fix.speedMps, fix.atMs, fix.source))
                        store.lastLocationAt = clock()
                        CommandResultRequest("SUCCEEDED", data = buildJsonObject { put("accuracyM", fix.accuracyM ?: -1.0) })
                    }
                }
                is CommandAction.ShowMessage -> {
                    notifier.showMessage(cmd.id.hashCode(), action.title.ifBlank { messages.messageFromAdmin() }, action.body)
                    CommandResultRequest("SUCCEEDED")
                }
                is CommandAction.Reject -> CommandResultRequest("FAILED", action.reason)
            }
            api.commandResult(cmd.id, result).orGone()
        }
    }

    private suspend fun collect(api: CustosApi) {
        val scopes = effectiveScopes()
        val now = clock()
        queue.enforceBounds(now)

        // BATTERY (DEVICE_INFO)
        if (ConsentGate.allows(app.custos.agent.domain.ActivityType.BATTERY, scopes)) {
            deviceInfo.battery()?.let { b ->
                val sample = BatterySample(b.level, b.charging, now)
                if (BatteryEventPolicy().shouldEmit(store.lastBattery, sample)) {
                    enqueueEvent(EventFactory.battery(b.level, b.charging, now))
                    store.lastBattery = sample
                }
            }
        }

        // APP_USAGE + PARENTAL_CONTROLS detection (both need Usage Access)
        val wantUsage = ConsentScope.APP_USAGE in scopes
        val wantParental = ConsentScope.PARENTAL_CONTROLS in scopes
        if ((wantUsage || wantParental) && permissions.hasUsageAccess()) {
            val floor = maxOf(store.enrolledAt, now - 7L * 24 * 3600 * 1000)
            val start = maxOf(store.usageCursor, floor).coerceAtMost(now)
            val agg = UsageAggregator(ignoredPackages = aggregatorIgnore).aggregate(usage.queryEvents(start, now), start, now)
            if (wantUsage) {
                val labels = HashMap<String, String>()
                agg.completed.filter { it.durationSec >= 1 }.forEach { s ->
                    enqueueEvent(EventFactory.appUsage(s, labels.getOrPut(s.packageName) { usage.appLabel(s.packageName) }))
                }
            }
            store.usageCursor = agg.nextCursor(now)
            if (wantParental) detectViolations(agg.completed + agg.open, now)
        }

        // APP_INVENTORY: full replace when changed, at most every 6 h otherwise
        if (ConsentScope.APP_INVENTORY in scopes) {
            val apps = inventory.collect()
            val hash = InventoryCollector.hash(apps)
            if (hash != store.inventoryHash || now - store.inventoryAt > 6 * 3600_000L) {
                if (api.putApplications(ApplicationsRequest(apps)).orGone() is ApiResult.Success) {
                    store.inventoryHash = hash
                    store.inventoryAt = now
                }
            }
        }

        // LOCATION at the policy interval
        if (ConsentScope.LOCATION in scopes && permissions.hasFineOrCoarseLocation() && permissions.locationServicesOn()) {
            val interval = (store.policy?.locationIntervalSec ?: 900).coerceAtLeast(60) * 1000L
            if (now - store.lastLocationAt >= interval) {
                location.currentFix()?.let { fix ->
                    enqueueLocation(EventFactory.location(fix.lat, fix.lng, fix.accuracyM, fix.altitudeM, fix.speedMps, fix.atMs, fix.source))
                    store.lastLocationAt = now
                }
            }
        }

        // Optional push token
        push.currentToken()?.let { api.pushToken(PushTokenRequest(push.provider, it)).orGone() }
    }

    private suspend fun detectViolations(sessions: List<app.custos.agent.domain.UsageSession>, now: Long) {
        val p = store.policy ?: return
        val zone = ZoneId.systemDefault()
        val rules = ParentalRules(
            dailyLimitsMinutes = p.appLimits.associate { it.packageName to it.dailyMinutes },
            blockedApps = p.blockedApps.toSet(),
            downtime = p.downtime?.let { DowntimeWindow.parse(it.enabled, it.start, it.end, it.timezone, zone) },
        )
        if (rules.isEmpty) return
        val midnight = ZonedDateTime.now(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()
        val totals = if (rules.dailyLimitsMinutes.isEmpty()) emptyMap() else
            UsageAggregator(ignoredPackages = aggregatorIgnore).aggregate(usage.queryEvents(midnight, now), midnight, now).totalsByPackage()
        val reported = PolicyViolationDetector.pruneReported(store.reportedViolations, LocalDate.now(zone))
        val found = PolicyViolationDetector(zone).detect(rules, sessions, totals, now, reported, usage.exemptPackages())
        for (v in found) {
            enqueueEvent(EventFactory.policyViolation(v, now))
            val app = v.packageName?.let { usage.appLabel(it) } ?: ""
            val (title, body) = when (v.rule) {
                ViolationRule.APP_BLOCKED -> messages.blockedTitle() to messages.blockedBody(app)
                ViolationRule.LIMIT_REACHED -> messages.limitTitle() to messages.limitBody(app)
                ViolationRule.DOWNTIME -> messages.downtimeTitle() to messages.downtimeBody(app)
            }
            notifier.showAlert(v.dedupKey.hashCode(), title, body)
        }
        store.reportedViolations = reported + found.map { it.dedupKey }
    }

    private suspend fun enqueueEvent(e: EventDto) {
        val type = app.custos.agent.domain.ActivityType.parse(e.type) ?: return
        if (!ConsentGate.allows(type, effectiveScopes())) return // never collect without consent
        if (!EventFactory.dataSizeOk(e.data)) return
        queue.enqueue(QueueKind.EVENT, e.type, CustosApi.JSON.encodeToString(EventDto.serializer(), e), clock())
    }

    private suspend fun enqueueLocation(l: LocationDto) {
        if (ConsentScope.LOCATION !in effectiveScopes()) return
        queue.enqueue(QueueKind.LOCATION, "LOCATION", CustosApi.JSON.encodeToString(LocationDto.serializer(), l), clock())
    }

    /** Queues an AGENT event (DEVICE_INFO scope). */
    suspend fun recordAgentEvent(kind: String, message: String? = null) = enqueueEvent(EventFactory.agent(kind, message, clock()))

    private suspend fun flush(api: CustosApi, force: Boolean) {
        val uploader = QueueUploader(
            api = api, store = queue, backoff = store, scopes = { effectiveScopes() },
            onConsentRequired = { refreshPolicy(api) }, clock = clock,
        )
        when (val r = uploader.flush(ignoreBackoff = force)) {
            FlushOutcome.Gone -> throw GoneSignal()
            FlushOutcome.Unauthorized -> store.lastFlush = "401 Unauthorized"
            is FlushOutcome.Deferred -> store.lastFlush = "deferred (${r.reason}), uploaded ${r.uploaded}"
            is FlushOutcome.Done -> store.lastFlush = "ok, uploaded ${r.uploaded}" +
                (if (r.droppedInvalid > 0) ", dropped invalid ${r.droppedInvalid}" else "") +
                (if (r.droppedNoConsent > 0) ", purged ${r.droppedNoConsent} without consent" else "")
        }
    }

    private companion object {
        const val TAG = "CustosSync"
    }
}

/** Localised strings used by background code (implemented with Android resources). */
interface UserMessages {
    fun messageFromAdmin(): String
    fun blockedTitle(): String
    fun blockedBody(app: String): String
    fun limitTitle(): String
    fun limitBody(app: String): String
    fun downtimeTitle(): String
    fun downtimeBody(app: String): String
}
