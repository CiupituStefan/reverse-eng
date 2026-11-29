package app.custos.agent.sync

import app.custos.agent.data.api.EventDto
import app.custos.agent.data.api.LocationDto
import app.custos.agent.domain.ActivityType
import app.custos.agent.domain.DeterministicIds
import app.custos.agent.domain.IsoTime
import app.custos.agent.domain.LocationSource
import app.custos.agent.domain.UsageAggregator
import app.custos.agent.domain.UsageSession
import app.custos.agent.domain.Violation
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Builds events whose `data` contains exactly the fields allowed by the table in API 3.4. */
object EventFactory {
    fun appUsage(s: UsageSession, appName: String): EventDto = EventDto(
        clientEventId = UsageAggregator.clientEventId(s),
        type = ActivityType.APP_USAGE.name,
        occurredAt = IsoTime.format(s.startMs),
        endedAt = IsoTime.format(s.endMs),
        data = buildJsonObject {
            put("packageName", s.packageName)
            put("appName", appName.take(200))
            put("durationSec", s.durationSec)
        },
    )

    fun battery(level: Double, charging: Boolean, atMs: Long): EventDto = EventDto(
        clientEventId = DeterministicIds.random(),
        type = ActivityType.BATTERY.name,
        occurredAt = IsoTime.format(atMs),
        data = buildJsonObject {
            put("level", level.coerceIn(0.0, 1.0))
            put("charging", charging)
        },
    )

    fun policyViolation(v: Violation, atMs: Long): EventDto = EventDto(
        // Deterministic per (rule, package, day) so a crash-retry never double-reports.
        clientEventId = DeterministicIds.fromKey("POLICY_VIOLATION|${v.dedupKey}"),
        type = ActivityType.POLICY_VIOLATION.name,
        occurredAt = IsoTime.format(atMs),
        data = buildJsonObject {
            put("rule", v.rule.name)
            v.packageName?.let { put("packageName", it) }
            put("detail", v.detail.take(500))
        },
    )

    fun geofence(geofenceId: String, transition: String, atMs: Long): EventDto = EventDto(
        clientEventId = DeterministicIds.random(),
        type = ActivityType.GEOFENCE.name,
        occurredAt = IsoTime.format(atMs),
        data = buildJsonObject {
            put("geofenceId", geofenceId)
            put("transition", transition)
        },
    )

    /** kind ∈ STARTED | STOPPED | UPDATED | ERROR */
    fun agent(kind: String, message: String?, atMs: Long): EventDto = EventDto(
        clientEventId = DeterministicIds.random(),
        type = ActivityType.AGENT.name,
        occurredAt = IsoTime.format(atMs),
        data = buildJsonObject {
            put("kind", kind)
            message?.let { put("message", it.take(500)) }
        },
    )

    fun location(
        lat: Double, lng: Double, accuracyM: Double?, altitudeM: Double?, speedMps: Double?,
        recordedAtMs: Long, source: LocationSource,
    ): LocationDto = LocationDto(
        clientEventId = DeterministicIds.random(),
        latitude = lat.coerceIn(-90.0, 90.0),
        longitude = lng.coerceIn(-180.0, 180.0),
        accuracyM = accuracyM,
        altitudeM = altitudeM,
        speedMps = speedMps,
        recordedAt = IsoTime.format(recordedAtMs),
        source = source.name,
    )

    fun dataSizeOk(data: JsonObject): Boolean = data.toString().toByteArray().size <= app.custos.agent.domain.QueuePolicy.MAX_DATA_BYTES
}
